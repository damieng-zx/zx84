/**
 * Spectrum SnapshotService — SNA/Z80/SZX/SP apply and Z80/SZX save.
 *
 * Ported verbatim from the MediaManager's Spectrum-typed snapshot half. The
 * one structural change: the "128K snapshot on a 48K machine" upgrade no
 * longer re-binds to a new Spectrum in place — the service asks the host via
 * requestModel('128k') and reports `needsReplay`; the shell re-dispatches the
 * same file to the machine the rebuild produced (which is 128K-class, so the
 * replayed apply cannot recurse).
 */

import type { MachineHost, SnapshotApplyResult, SnapshotService } from '@/machines/machine.ts';
import type { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { is128kClass, isPlus2AClass } from '@/models.ts';
import { isTimex2068Class, timex2068IsNtsc, ramBankCountFor } from '@/machines/spectrum/models.ts';
import { loadSNA } from '@/machines/spectrum/snapshots/sna.ts';
import { loadZ80, saveZ80 } from '@/machines/spectrum/snapshots/z80format.ts';
import { loadSZX, saveSZX, saveSZXSync, applySZXPaging, type SZXBoard, type SZXUlaPlus } from '@/machines/spectrum/snapshots/szx.ts';
import { loadSP } from '@/machines/spectrum/snapshots/sp.ts';
import { parseRzx } from '@/machines/spectrum/snapshots/rzx.ts';
import { RzxPlayer } from '@/machines/spectrum/rzx-player.ts';
import { hasBoardIssueOption, type SpectrumModel } from '@/machines/spectrum/models.ts';

/** What a Timex snapshot's machine is called in the prompt that offers to switch to it. */
const TIMEX_NAMES: Partial<Record<SpectrumModel, string>> = { tc2048: 'TC2048', ts2068: 'Timex 2068' };

export class SpectrumSnapshotService implements SnapshotService {
  constructor(private readonly s: Spectrum, private readonly host: () => MachineHost | null) {}

  formats(): { ext: string; canSave: boolean }[] {
    // .z80 holds at most 128K of RAM and has no Scorpion paging, so the larger
    // machines (Pentagon 512/1024, Scorpion) cannot *write* it, and the 2068 saves
    // .szx only — but every Spectrum can still
    // load one, so the entry stays with `canSave` false. `savesFormat` is the
    // one rule the descriptor's Save menu and this list both read.
    // .szx leads because it is the format a Spectrum prefers to save.
    return [
      { ext: '.szx', canSave: true },
      { ext: '.z80', canSave: this.savesFormat('.z80') },
      { ext: '.sna', canSave: false },
      { ext: '.sp', canSave: false },
      { ext: '.rzx', canSave: false },
    ];
  }

  /** Whether this machine can write a snapshot in `ext` (see `formats`). */
  savesFormat(ext: string): boolean {
    if (ext === '.szx') return true;
    if (ext === '.z80') return ramBankCountFor(this.s.model) <= 8 && !isTimex2068Class(this.s.model);
    return false;
  }

  /** Ask the host for a 128K-class rebuild. False (declined / no host) keeps
   *  the current machine in service. */
  private async upgradeTo128k(reason: string): Promise<boolean> {
    const host = this.host();
    if (!host) return false;
    return host.requestModel('zx128k', reason);
  }

  /** A Timex snapshot belongs on the Timex it came from (its hi-res screens mean
   *  nothing to a 48K, and its ROM is not another Timex family's): ask the host for
   *  one. False (declined / no host) loads it as it is. `target` is the model the
   *  file names; a 2068 file (TS2068 or TC2068) is happy on a 2068 in either TV
   *  standard, a TC2048 file only on a TC2048. */
  private async switchToTimex(target: SpectrumModel, reason: string): Promise<boolean> {
    const host = this.host();
    if (!host) return false;
    return host.requestModel(target, reason);
  }

  /** Whether a snapshot of `target` needs the machine changed to run. */
  private needsTimexSwitch(target: SpectrumModel | null): target is SpectrumModel {
    if (target === null) return false;
    const model = this.s.model;
    return isTimex2068Class(target) ? !isTimex2068Class(model) : model !== target;
  }

  /** The Timex model an SZX machine id names, or null for any other machine. */
  private static timexModelOfSzx(machineId: number | undefined): SpectrumModel | null {
    return machineId === 8 ? 'tc2048' : machineId === 9 || machineId === 12 ? 'ts2068' : null;
  }

  /** Put the Timex screen mode a snapshot recorded back on port 0xFF, and the dock /
   *  EXROM chunks back on ports 0xF4 and 0xFF bit 7. The cartridge itself is not in a
   *  snapshot, so on a 2068 a DOCK chunk is only paged in while one is fitted:
   *  swapping an empty dock over RAM would blank the program. A TC2048 has no dock,
   *  so its chunks read 0xFF as they did when the file was saved. */
  private applyTimexDec(dec: number | undefined, f4?: number): void {
    const s = this.s;
    if (s.timex === null || dec === undefined) return;
    s.timex.write(dec);
    s.ula.setTimexVideo(dec);
    const mmu = s.memory.timexMmu;
    if (mmu !== null) {
      const dockEmpty = mmu.hasExrom && !s.timex.exRom && mmu.cart === null;
      mmu.select(dockEmpty ? 0 : (f4 ?? 0), s.timex.exRom);
    }
  }

  /** The board state an .szx records beyond the CPU, memory and AY. */
  private szxBoard(): SZXBoard {
    const s = this.s;
    const plus = s.ulaplus;
    return {
      portFE: s.ula.lastOut, issue2: s.boardIssue2, timexDec: s.timex?.dec, timexF4: s.memory.timexMmu?.f4,
      ntsc: timex2068IsNtsc(s.locale),
      ulaPlus: plus.fitted
        ? { register: plus.register, paletteOn: plus.paletteOn, entries: plus.entries, portFF: s.timex?.dec ?? 0 }
        : undefined,
    };
  }

  /**
   * Put back the ULAplus state an .szx recorded. A file whose PLTT block shows
   * the palette in use (on, or any entry set) fits ULAplus if it is not fitted,
   * and has the host record it as the Hardware-pane option, as for the board
   * issue. A block with the palette off and all zero says nothing a program
   * needs, so it fits nothing.
   */
  private applyUlaPlus(saved: SZXUlaPlus | undefined): void {
    const s = this.s;
    if (saved === undefined) return;
    const used = saved.paletteOn || saved.entries.some(e => e !== 0);
    if (!s.ulaplus.fitted) {
      if (!used) return;
      s.setUlaPlusFitted(true);
      this.host()?.setFlagSetting?.('ulaplus', true);
    }
    s.ulaplus.restore(saved.register, saved.paletteOn, saved.entries);
    s.syncUlaPlus();
  }

  /**
   * Fit the board revision a 16K/48K snapshot records (SZX KEYB ZXSTKF_ISSUE2,
   * .z80 byte 29 bit 2), and have the host record it as the Hardware-pane
   * option so the pane and the next session agree with the running machine.
   * A file that says nothing (no KEYB block) leaves the board alone.
   */
  private applyBoardIssue(issue2: boolean | undefined): void {
    const s = this.s;
    if (issue2 === undefined || !hasBoardIssueOption(s.model) || issue2 === s.boardIssue2) return;
    s.setBoardIssue2(issue2);
    this.host()?.setFlagSetting?.('spectrum-issue2', issue2);
  }

  async apply(data: Uint8Array, filename: string): Promise<SnapshotApplyResult> {
    const s = this.s;
    const model = s.model;
    const ext = filename.toLowerCase().split('.').pop();

    try {
      if (ext === 'rzx') return await this.applyRzx(data, filename);

      if (ext === 'sna') {
        if (data.length > 49179 && !is128kClass(model)) {
          if (await this.upgradeTo128k(`128K SNA: ${filename}`)) {
            return { ok: true, needsReplay: true, message: '' };
          }
          return { ok: false, message: '128K SNA requires a 128K ROM — load one first' };
        }
        s.stop();
        s.reset();
        const result = loadSNA(data, s.cpu, s.memory);
        if (!result.is128K && is128kClass(model)) s.memory.selectSnapshot48KRom();
        s.ula.borderColor = result.borderColor;
        s.start();
        return { ok: true, message: `Loaded ${result.is128K ? '128K' : '48K'} SNA: ${filename}` };
      }

      if (ext === 'z80') {
        s.stop();
        s.reset();
        const result = loadZ80(data, s.cpu, s.memory);
        if (this.needsTimexSwitch(result.sourceModel ?? null)) {
          if (await this.switchToTimex(result.sourceModel!, `${TIMEX_NAMES[result.sourceModel!]} .z80: ${filename}`)) {
            return { ok: true, needsReplay: true, message: '' };
          }
        }
        if (result.is128K && !is128kClass(model)) {
          if (await this.upgradeTo128k(`128K .z80: ${filename}`)) {
            return { ok: true, needsReplay: true, message: '' };
          }
          s.start();
          return { ok: false, message: '128K .z80 snapshot requires a 128K ROM — load one first' };
        }
        if (!result.is128K && is128kClass(model)) s.memory.selectSnapshot48KRom();
        s.ula.borderColor = result.borderColor;
        this.applyTimexDec(result.timexDec, result.timexF4);
        if (!result.is128K) this.applyBoardIssue(result.issue2);
        if (result.ayRegs) {
          s.ay.setRegisters(result.ayRegs);
          if (result.ayCurrentReg !== undefined) s.ay.selectedReg = result.ayCurrentReg;
        }
        if (result.frameTStates !== undefined) s.resumeAtFrameOffset(result.frameTStates);
        s.start();
        return { ok: true, message: `Loaded ${result.is128K ? '128K' : '48K'} .z80: ${filename}` };
      }

      if (ext === 'szx') {
        s.stop();
        s.reset();
        const result = await loadSZX(data, s.cpu, s.memory);
        const szxTimex = SpectrumSnapshotService.timexModelOfSzx(result.machineId);
        if (this.needsTimexSwitch(szxTimex)) {
          if (await this.switchToTimex(szxTimex, `${TIMEX_NAMES[szxTimex]} .szx: ${filename}`)) {
            return { ok: true, needsReplay: true, message: '' };
          }
        }
        if (result.is128K && !is128kClass(model)) {
          if (await this.upgradeTo128k(`128K .szx: ${filename}`)) {
            return { ok: true, needsReplay: true, message: '' };
          }
          s.start();
          return { ok: false, message: '128K .szx snapshot requires a 128K ROM — load one first' };
        }
        // Apply paging state for 128K (shared with the browser-refresh resume path).
        applySZXPaging(s.memory, isPlus2AClass(model), result);
        if (!result.is128K && is128kClass(model)) s.memory.selectSnapshot48KRom();
        if (result.portFE !== undefined) s.ula.writePort(result.portFE);
        s.ula.borderColor = result.borderColor;
        this.applyTimexDec(result.timexDec, result.timexF4);
        this.applyUlaPlus(result.ulaPlus);
        if (!result.is128K) this.applyBoardIssue(result.issue2);
        if (result.ayRegs) {
          s.ay.setRegisters(result.ayRegs);
          if (result.ayCurrentReg !== undefined) s.ay.selectedReg = result.ayCurrentReg;
        }
        s.resumeAtFrameOffset(s.cpu.tStates); // dwCyclesStart
        s.start();
        return { ok: true, message: `Loaded ${result.is128K ? '128K' : '48K'} .szx: ${filename}` };
      }

      if (ext === 'sp') {
        s.stop();
        s.reset();
        const result = loadSP(data, s.cpu, s.memory);
        if (result.is128K && !is128kClass(model)) {
          if (await this.upgradeTo128k(`128K .sp: ${filename}`)) {
            return { ok: true, needsReplay: true, message: '' };
          }
          s.start();
          return { ok: false, message: '128K .sp snapshot requires a 128K ROM — load one first' };
        }
        if (result.is128K) {
          s.memory.port7FFD = result.port7FFD;
          s.memory.currentBank = result.port7FFD & 0x07;
          s.memory.currentROM = (result.port7FFD >> 4) & 1;
          s.memory.pagingLocked = (result.port7FFD & 0x20) !== 0;
          s.memory.applyBanking();
          // .sp carries no 1FFD (128K/+2 paging only): map for +2A/+3.
          s.memory.selectSnapshot128KRom();
        } else if (is128kClass(model)) {
          s.memory.selectSnapshot48KRom();
        }
        s.ula.borderColor = result.borderColor;
        s.ula.flashState = result.flashState;
        s.start();
        return { ok: true, message: `Loaded ${result.is128K ? '128K' : '48K'} .sp: ${filename}` };
      }

      return { ok: false, message: `Unknown format: .${ext}` };
    } catch (e) {
      return { ok: false, message: `Error: ${(e as Error).message}` };
    }
  }

  /**
   * Play an RZX input recording: load the snapshot it starts from (through the
   * branch above for its format, so a 128K or Timex recording gets the machine
   * it needs the same way a plain snapshot does), then hand the Spectrum the
   * recording. A model switch replays the whole .rzx on the new machine.
   */
  private async applyRzx(data: Uint8Array, filename: string): Promise<SnapshotApplyResult> {
    const rzx = parseRzx(data);
    const first = rzx.sessions[0].snapshot!;
    const loaded = await this.apply(first.data, `${filename}.${first.ext}`);
    if (!loaded.ok || loaded.needsReplay) return loaded;
    const player = new RzxPlayer(rzx);
    this.playRzx(player);
    const by = rzx.creator ? `, recorded with ${rzx.creator.name} ${rzx.creator.major}.${rzx.creator.minor}` : '';
    return { ok: true, message: `Playing RZX: ${filename} (${player.totalFrames} frames${by})` };
  }

  /** Start playing `player`'s recording from the state just loaded (its first
   *  session's snapshot). */
  private playRzx(player: RzxPlayer): void {
    const s = this.s;
    s.onRzxEvent = (p, event) => this.onRzxEvent(p, event);
    s.startRzx(player);
  }

  /** The Spectrum's playback calls: load a later session's snapshot, or say
   *  how playback ended. */
  private onRzxEvent(player: RzxPlayer, event: 'snapshot' | 'end'): void {
    if (event === 'end') {
      const msg = player.endReason === 'desync'
        ? `RZX playback lost sync (${player.detail}) — you have control`
        : player.endReason === 'finished'
          ? 'RZX recording finished — you have control'
          : 'RZX playback stopped — you have control';
      this.host()?.setStatus(msg);
      return;
    }
    // A later session starts from its own snapshot. This call comes from inside
    // the frame loop, so the load waits for it to finish; until then the
    // player's awaitingSnapshot keeps the Spectrum from running anything.
    setTimeout(() => { void this.loadRzxSession(player); }, 0);
  }

  private async loadRzxSession(player: RzxPlayer): Promise<void> {
    const s = this.s;
    if (s.rzx !== player) return; // stopped or replaced meanwhile
    const snap = player.sessionSnapshot!;
    s.rzx = null; // the load's reset must not end the playback it continues
    const r = await this.apply(snap.data, `rzx-session.${snap.ext}`);
    if (r.ok && !r.needsReplay) {
      s.resumeRzx(player);
    } else {
      player.stop();
      this.host()?.setStatus(`RZX playback stopped: the next part's snapshot did not load (${r.message})`);
    }
  }

  stopReplay(): void {
    this.s.stopRzx();
  }

  /** T-state at which the current frame's INT fired. Saves normally happen
   *  between runFrame calls, when cpu.tStates has already passed the frame end
   *  and the next frame (INT) starts at frameStart + tpf. */
  private currentFrameStart(): number {
    const s = this.s;
    const fs = s.contention.frameStartTStates;
    const tpf = s.contention.timing.tStatesPerFrame;
    return s.cpu.tStates - fs >= tpf ? fs + tpf : fs;
  }

  async save(ext: string): Promise<Uint8Array> {
    const s = this.s;
    if (ext === 'szx' || ext === '.szx') {
      return saveSZX(s.cpu, s.memory, s.ula.borderColor, s.model, this.currentFrameStart(), s.ay.getRegisters(), s.ay.selectedReg,
        this.szxBoard());
    }
    if (ext === 'z80' || ext === '.z80') {
      // SZX is the 2068's snapshot: this writer has no hardware mode for it.
      if (isTimex2068Class(s.model)) throw new Error('A Timex 2068 saves snapshots as .szx');
      return saveZ80(s.cpu, s.memory, s.ula.borderColor, s.variant.hasBanking, s.ay.getRegisters(), s.ay.selectedReg,
        s.cpu.tStates - this.currentFrameStart(), s.model as SpectrumModel, s.boardIssue2, s.timex?.dec);
    }
    throw new Error(`Unsupported snapshot save format: ${ext}`);
  }

  /** Synchronous SZX snapshot for the shell's beforeunload refresh path. */
  saveSync(): Uint8Array {
    const s = this.s;
    return saveSZXSync(
      s.cpu, s.memory, s.ula.borderColor, s.model as SpectrumModel,
      this.currentFrameStart(), s.ay.getRegisters(), s.ay.selectedReg,
      this.szxBoard(),
    );
  }

  /** Restore a saveSync() SZX blob on the same model (browser-refresh resume).
   *  Mirrors the szx branch of apply() minus the model-upgrade check because a
   *  refresh never crosses models. */
  async restoreSync(data: Uint8Array): Promise<boolean> {
    const s = this.s;
    s.stop();
    s.reset();
    const result = await loadSZX(data, s.cpu, s.memory);
    applySZXPaging(s.memory, s.variant.hasSpecialPaging, result);
    if (result.portFE !== undefined) s.ula.writePort(result.portFE);
    s.ula.borderColor = result.borderColor;
    this.applyTimexDec(result.timexDec, result.timexF4);
    this.applyUlaPlus(result.ulaPlus);
    if (!result.is128K) this.applyBoardIssue(result.issue2);
    if (result.ayRegs) {
      s.ay.setRegisters(result.ayRegs);
      if (result.ayCurrentReg !== undefined) s.ay.selectedReg = result.ayCurrentReg;
    }
    s.resumeAtFrameOffset(s.cpu.tStates); // dwCyclesStart
    s.start();
    return true;
  }
}
