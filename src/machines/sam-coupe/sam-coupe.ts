import { Audio } from '@/audio.ts';
import { WD1772 } from '@/cores/wd1772.ts';
import { Z80 } from '@/cores/z80.ts';
import { BEAM_IO, type BeamInfo, type BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { BorderMode, Machine, MachineHost, MachineServices, SettingsView } from '@/machines/machine.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { CLOCK, DISPLAY_START, FRAME, HEIGHT, LINE, SamAsic, WIDTH } from './asic.ts';
import { SamCassette } from './cassette.ts';
import { samDescriptor } from './descriptor.ts';
import { MEMORY_WRITE_T, PORT_WRITE_T, wireBus } from './io.ts';
import { SamKeyboard } from './keyboard.ts';
import { ONE_MEG_PAGES, SamMemory } from './memory.ts';
import { parseSamRam, type SamCoupeModel, type SamRamKb } from './models.ts';
import { samServices } from './services/index.ts';
import { SamInspection } from './services/inspect.ts';
import { loadRaster, saveRaster } from './snapshots/raster.ts';
import { saveMedia } from './snapshots/state.ts';
import { SamSound } from './sound.ts';

export class SamCoupeMachine extends Z80MachineBase implements Machine {
  readonly kind = 'sam-coupe';
  readonly cpuClockHz = CLOCK;
  readonly tStatesPerFrame = FRAME;
  readonly frameWidth = WIDTH;
  readonly frameHeight = HEIGHT;
  readonly cpu = new Z80();
  readonly memory: SamMemory;
  readonly keyboard = new SamKeyboard();
  readonly mouse = this.keyboard.mouse;
  readonly drives = [new WD1772(), new WD1772()];
  diskAccess = false;
  readonly cassette = new SamCassette();
  private turboMedia = false;
  get diskLoading(): boolean {
    return this.turboMedia && (this.drives[0].busy || !!this.drives[1]?.busy);
  }
  get loadingTurbo(): boolean {
    return this.diskLoading || (this.turboMedia && this.cassette.loading);
  }
  lastDrive = 0;
  readonly asic: SamAsic;
  readonly audio = new Audio();
  readonly mixer = new AudioMixer(CLOCK);
  readonly sound = new SamSound(this.mixer, this.audio);
  protected get audioChip(): SamSound { return this.sound; }
  protected override tracer = new Z80Trace(this);
  host: MachineHost | null = null;
  readonly inspection = new SamInspection(this);
  readonly services: MachineServices;
  keyboardRead = false;
  speakerChanged = false;

  constructor(readonly model: SamCoupeModel, public display: IScreenRenderer | null = null, ramKb: SamRamKb = 512) {
    super();
    this.memory = new SamMemory(ramKb);
    this.asic = new SamAsic(this.memory);
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    wireBus(this);
    this.services = samServices(this);
  }

  get descriptor() { return samDescriptor(this.model); }
  get pixels(): Uint8Array { return this.asic.pixels; }
  get frameTime(): number { return this.cpu.tStates - this.frameStartT; }
  protected framePixels(): Uint8Array { return this.pixels; }
  protected inTurbo(): boolean { return this.turbo || this.loadingTurbo; }
  attachHost(host: MachineHost): void { this.host = host; }
  loadROM(data: Uint8Array): void { this.memory.loadROM(data); }
  applySettings(view: SettingsView): void {
    this.memory.setInternalRam(parseSamRam(view.get('sam-ram', this.memory.ramKb + 'k')));
    this.memory.setExpansion(view.get('sam-one-meg', false));
    this.audio.setVolume(view.get('volume', 70) / 100);
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.sound.setGains(gains.beeper, gains.psg);
    this.turboMedia = view.get('tape-turbo-load', true);
    this.cassette.autoRewind = view.get('tape-auto-rewind', true);
    this.setDriveCount(view.get<number>('drive-count:sam-coupe', 2) === 1 ? 1 : 2);
    this.drives[0].writeProtected = view.get('write-protect-a', false);
    if (this.drives[1]) this.drives[1].writeProtected = view.get('write-protect-b', false);
  }

  // Each fitted module includes its own controller. Removing a module
  // releases its ports, whereas ejecting its disk leaves the latches alive.
  setDriveCount(count: 1 | 2): void {
    if (count === this.drives.length) return;
    if (count === 2) this.drives.push(new WD1772());
    else {
      this.drives.pop();
      this.lastDrive = 0;
      this.diskAccess = false;
    }
  }

  busTime(t: number): number { return this.frameStartT + t; }

  // Each module has its own controller. Absolute time retains the fractional
  // microsecond between calls, including instructions crossing a frame edge.
  diskPort(port: number, t: number): WD1772 | undefined {
    const index = (port >> 4) & 1;
    const drive = this.drives[index];
    if (!drive) return undefined;
    this.diskAccess = true;
    this.lastDrive = index;
    drive.advanceTo(Math.floor(this.busTime(t) / 6));
    return drive;
  }

  ocrScreenForMcp(): string { return this.inspection.text(); }

  ramExportBytes() {
    const data = new Uint8Array(this.memory.ramBankCount * 0x4000);
    for (let i = 0; i < this.memory.ramBankCount; i++) data.set(this.memory.getRamBank(i), i * 0x4000);
    return { data, filename: this.model + '-ram.bin' };
  }

  resolveMemoryRegion(value: string) {
    if (this.memory.expanded && /^ext\d+$/.test(value)) {
      const page = Number(value.slice(3));
      if (page < ONE_MEG_PAGES) return { data: this.memory.getRamBank(this.memory.ram.length + page), baseAddr: 0 };
    }
    if (value === 'rom0') return { data: this.memory.rom[0], baseAddr: 0 };
    if (value === 'rom1') return { data: this.memory.rom[1], baseAddr: 0xc000 };
    return null;
  }

  setBorderSize(mode: BorderMode): void {
    const x = 28 * (2 - mode);
    const y = 24 * (2 - mode);
    this.display?.setViewport(x, y, WIDTH - 2 * x, HEIGHT - 2 * y);
  }

  armBootTrap(kind: string): void {
    if (kind === 'disk' && this.drives[0].image) this.keyboard.armDiskBoot();
  }

  reset(): void {
    this.stop();
    this.cpu.reset();
    for (const drive of this.drives) drive.reset();
    this.diskAccess = false;
    this.memory.reset();
    this.keyboard.reset();
    this.mouse.reset();
    this.asic.reset();
    this.sound.reset();
    this.cassette.reset();
    this.audio.reset();
    this.frameStartT = 0;
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  stateRomCrcs(): number[] { return this.memory.rom.map(page => crc32(page)); }

  saveState(w: StateWriter, portable: boolean): void {
    this.completeFrame();
    w.section('MEDI', () => saveMedia(this, w, portable));
    w.section('Z80 ', () => {
      this.cpu.saveState(w);
      w.f64(this.frameNumber); w.f64(this.frameStartT); w.f64(this.frameEndT);
      w.bool(this.keyboard.breakPending); w.bool(this.keyboardRead); w.bool(this.speakerChanged);
      w.bool(this.diskAccess); w.u8(this.lastDrive);
    });
    w.section('RAM ', () => {
      w.u8(this.memory.ramBankCount); w.u8(this.memory.lmpr); w.u8(this.memory.hmpr);
      for (let i = 0; i < this.memory.ramBankCount; i++) w.raw(this.memory.getRamBank(i));
      if (this.memory.expanded) {
        w.raw(this.memory.externalPages);
        w.u8(this.memory.externalUnit);
      }
    });
    w.section('ASIC', () => this.asic.saveState(w));
    w.section('SND ', () => this.sound.saveState(w));
    w.section('FDC1', () => this.drives[0].saveState(w));
    if (this.drives[1]) w.section('FDC2', () => this.drives[1].saveState(w));
    w.section('TAPE', () => this.cassette.saveState(w));
    saveRaster(w, this);
    this.mouse.saveState(w, this.cpu.tStates);
  }

  /** The snapshot service resolves MEDI before either pass. No CPU time
   * elapses during restore, including when rebuilding the display. */
  loadState(r: StateReader): void {
    const section = (tag: string, read: (s: StateReader) => void) => {
      const s = r.section(tag);
      read(s);
      if (s.remaining) throw new Error('Invalid SAM section ' + tag);
    };
    this.resetFrameCount();
    this.resumeSkipPc = -1;
    this.keyboard.cancelDiskBoot();
    this.keyboard.releaseAll();
    section('Z80 ', s => {
      this.cpu.loadState(s);
      this.frameNumber = s.f64(); this.frameStartT = s.f64(); this.frameEndT = s.f64();
      this.keyboard.breakPending = s.bool(); this.keyboardRead = s.bool(); this.speakerChanged = s.bool();
      this.diskAccess = s.bool(); this.lastDrive = s.u8();
      const now = this.cpu.tStates;
      if (![now, this.frameNumber, this.frameStartT, this.frameEndT].every(Number.isSafeInteger) ||
          now < 0 || this.frameNumber < 0 || this.frameStartT < 0 || this.cpu.im > 2 || this.lastDrive >= this.drives.length ||
          (this.frameEndT !== -1 && (this.frameEndT !== this.frameStartT + FRAME || now < this.frameEndT))) {
        throw new Error('Invalid SAM processor or frame clock');
      }
    });
    section('RAM ', s => {
      // Sixteen or 32 internal banks. A fitted pack adds exactly 64 banks
      // followed by the independent C and D selectors.
      const banks = s.u8();
      const extra = banks > ONE_MEG_PAGES ? ONE_MEG_PAGES : 0;
      const ramKb = (banks - extra) * 16;
      if (ramKb !== 256 && ramKb !== 512) throw new Error('Wrong SAM memory size');
      const low = s.u8(), high = s.u8();
      this.memory.setInternalRam(ramKb);
      this.memory.setExpansion(extra !== 0);
      for (let i = 0; i < this.memory.ramBankCount; i++) s.rawInto(this.memory.getRamBank(i));
      if (extra) {
        s.rawInto(this.memory.externalPages);
        // Older states used unit zero. Keep their guest page tables valid
        // until reset, including selectors written after the restore.
        const unit = s.remaining ? s.u8() : 0;
        if (unit !== 0 && unit !== 1) throw new Error('Invalid SAM RAM unit');
        this.memory.externalUnit = unit;
      }
      this.memory.page(low, high);
    });
    section('ASIC', s => this.asic.loadState(s));
    section('SND ', s => this.sound.loadState(s));
    section('FDC1', s => this.drives[0].loadState(s));
    if (this.drives[1]) section('FDC2', s => this.drives[1].loadState(s));
    section('TAPE', s => this.cassette.loadState(s));
    if (r.peekSection('RAST')) section('RAST', s => loadRaster(s, this.pixels));
    this.mouse.setMode(null);
    if (r.peekSection('MOUS')) section('MOUS', s => this.mouse.loadState(s, this.cpu.tStates));
    if (r.remaining) throw new Error('Unexpected SAM snapshot data');
    this.audio.reset();
    this.needsDisplay = true;
  }

  beam(offset = 0): BeamPos {
    // A bus transfer or watchpoint stop can cross frame INT before the
    // instruction loop has closed the old frame. Normalize before filtering.
    const pos = this.gridBeam();
    pos.t += offset;
    if (pos.t >= FRAME) {
      pos.frame++;
      pos.t -= FRAME;
    }
    return pos;
  }

  protected override logAccess(addr: number, value: number, write: boolean, port: boolean, values?: number[]): void {
    const log = this.beamLog;
    if (!log || (values && !values.includes(value))) return;
    const offset = write ? (port ? PORT_WRITE_T : MEMORY_WRITE_T) : 0;
    const pos = this.beam(offset);
    log.push(BEAM_IO, pos.frame, pos.t, this.insnPc, addr, value, (write ? 1 : 0) | (port ? 2 : 0));
  }

  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: LINE, linesPerFrame: FRAME / LINE, displayStart: DISPLAY_START,
      note: 'Frame INT at line 0. The first display fetch is at line 68 T128, with output four T later',
      accessNote: 'SAM timestamps mark memory read grants, port input samples and write completion after waits.',
    };
  }

  advanceSound(t: number): void {
    this.sound.advance(t, (this.asic.border >> 4) & 1, this.speedMultiplier !== 1 || this.loadingTurbo);
  }

  private advanceMedia(): void {
    this.cassette.advance(this.cpu.tStates);
    const us = Math.floor(this.cpu.tStates / 6);
    this.drives[0].advanceTo(us);
    this.drives[1]?.advanceTo(us);
  }

  private pauseFrame(): void {
    this.advanceMedia();
    this.advanceSound(this.frameTime);
    this.asic.flush(this.frameTime);
    this.midFrame = this.needsDisplay = true;
  }

  private interruptLabel(t: number): string | null {
    if (this.keyboard.breakPending) return 'NMI (BREAK)';
    if (!this.cpu.iff1 || this.cpu.eiDelay) return null;
    const status = this.asic.status(t);
    if (!(status & 8)) return 'INT (FRAME)';
    return status & 1 ? null : 'INT (LINE)';
  }

  protected override interruptEntryPending(): boolean {
    return this.interruptLabel(this.frameTime) !== null;
  }

  stepEvent(): string | null {
    return this.interruptLabel(this.beam().t) ?? (this.cpu.halted ? 'HALT (wait)' : null);
  }

  private stepping = false;

  stepInstruction(): void {
    // A watchpoint can stop after an instruction that crossed frame INT.
    // Close that frame first so the requested step still does real work.
    if (this.midFrame && this.cpu.tStates >= this.frameEndT) this.tick();
    this.resumeSkipPc = -1;
    this.stepping = true;
    try {
      this.tick();
    } finally {
      this.stepping = false;
    }
  }

  stepHalted(): void {
    // An enabled HALT wakes on LINE, FRAME or BREAK. A masked HALT
    // still performs one fetch. A frame is enough to reach the next INT.
    const limit = this.cpu.tStates + FRAME;
    do {
      this.stepInstruction();
    } while (this.cpu.halted && this.cpu.iff1 && !this.stopReason && this.cpu.tStates < limit);
  }

  private executeOne(debugStep: boolean): boolean {
    const cpu = this.cpu;
    // Acknowledge runs outside step(). Attribute stack/vector accesses
    // to the interrupted PC and stop before executing the handler.
    if (this.keyboard.breakPending) {
      this.keyboard.breakPending = false;
      this.insnPc = cpu.pc;
      cpu.nmi();
      return this.memWatchHit !== null;
    }
    if (cpu.iff1 && this.asic.status(this.frameTime) !== 31) {
      this.insnPc = cpu.pc;
      if (cpu.interrupt()) return this.memWatchHit !== null;
    }
    if (debugStep) this.beforeInsn(cpu.pc);
    cpu.step();
    return debugStep && this.afterInsn();
  }

  protected runFrame(): void {
    if (!this.openFrame(FRAME)) {
      this.asic.beginFrame(this.frameNumber);
      this.diskAccess = this.keyboardRead = this.speakerChanged = false;
      this.mouse.sampled = this.sound.active = this.cassette.sampled = false;
    }
    this.portWatchHit = this.memWatchHit = null;
    const cpu = this.cpu;
    if (this.stepping) {
      this.executeOne(true);
      if (cpu.tStates < this.frameEndT) return this.pauseFrame();
    } else {
      const debugStep = this.needsInstructionChecks();
      while (cpu.tStates < this.frameEndT) {
        if ((debugStep && this.checkStops(cpu.pc)) || this.executeOne(debugStep)) return this.pauseFrame();
      }
    }
    this.advanceMedia();
    this.asic.flush(FRAME);
    this.keyboard.advanceDiskBoot(this.keyboardRead);
    this.sound.finishFrame((this.asic.border >> 4) & 1, this.speedMultiplier !== 1 || this.loadingTurbo);
    this.needsDisplay = true;
  }
}
