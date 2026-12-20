import { Audio } from '@/audio.ts';
import { WD1772 } from '@/cores/wd1772.ts';
import { Z80 } from '@/cores/z80.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { BorderMode, Machine, MachineHost, MachineServices, SettingsView } from '@/machines/machine.ts';
import { soundDeviceGains } from '@/machines/machine.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { CLOCK, FRAME, HEIGHT, LINE, SamAsic, WIDTH } from './asic.ts';
import { SamCassette } from './cassette.ts';
import { samDescriptor } from './descriptor.ts';
import { wireBus } from './io.ts';
import { SamKeyboard } from './keyboard.ts';
import { SamMemory } from './memory.ts';
import type { SamCoupeModel } from './models.ts';
import { samServices } from './services/index.ts';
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
  readonly drives = [new WD1772(), new WD1772()] as const;
  diskAccess = false;
  readonly cassette = new SamCassette();
  private turboMedia = false;
  get diskLoading(): boolean {
    return this.turboMedia && (this.drives[0].busy || this.drives[1].busy);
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
  readonly services: MachineServices;
  keyboardRead = false;
  speakerChanged = false;

  constructor(readonly model: SamCoupeModel, public display: IScreenRenderer | null = null) {
    super();
    this.memory = new SamMemory(model);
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
    this.audio.setVolume(view.get('volume', 70) / 100);
    const gains = soundDeviceGains(this.descriptor.ui.soundDevices, view);
    this.sound.setGains(gains.beeper, gains.psg);
    this.turboMedia = view.get('tape-turbo-load', true);
    this.cassette.autoRewind = view.get('tape-auto-rewind', true);
    this.drives[0].writeProtected = view.get('write-protect-a', false);
    this.drives[1].writeProtected = view.get('write-protect-b', false);
  }

  busTime(t: number): number { return this.frameStartT + t; }

  // Each module has its own controller. Absolute time retains the fractional
  // microsecond between calls, including instructions crossing a frame edge.
  diskPort(port: number, t: number): WD1772 {
    this.diskAccess = true;
    this.lastDrive = (port >> 4) & 1;
    const drive = this.drives[this.lastDrive];
    drive.advanceTo(Math.floor(this.busTime(t) / 6));
    return drive;
  }

  ocrScreenForMcp(): string { return 'SAM Coupé screen transcription is unavailable'; }

  ramExportBytes() {
    const data = new Uint8Array(this.memory.ramBankCount * 0x4000);
    this.memory.ram.forEach((page, i) => data.set(page, i * 0x4000));
    return { data, filename: this.model + '-ram.bin' };
  }

  resolveMemoryRegion(value: string) {
    if (value === 'rom0') return { data: this.memory.rom[0], baseAddr: 0 };
    if (value === 'rom1') return { data: this.memory.rom[1], baseAddr: 0xc000 };
    return null;
  }

  setBorderSize(mode: BorderMode): void {
    const x = 28 * (2 - mode);
    const y = 24 * (2 - mode);
    this.display?.setViewport(x, y, WIDTH - 2 * x, HEIGHT - 2 * y);
  }

  reset(): void {
    this.stop();
    this.cpu.reset();
    for (const drive of this.drives) drive.reset();
    this.diskAccess = false;
    this.memory.reset();
    this.keyboard.reset();
    this.asic.reset();
    this.sound.reset();
    this.cassette.reset();
    this.audio.reset();
    this.frameStartT = 0;
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: LINE, linesPerFrame: 312, displayStart: 68,
      note: 'Frame INT at line 0. The first display fetch is at line 68 T128, with output four T later.',
    };
  }

  advanceSound(t: number): void {
    this.sound.advance(t, (this.asic.border >> 4) & 1, this.speedMultiplier !== 1 || this.loadingTurbo);
  }

  private advanceMedia(): void {
    this.cassette.advance(this.cpu.tStates);
    const us = Math.floor(this.cpu.tStates / 6);
    this.drives[0].advanceTo(us);
    this.drives[1].advanceTo(us);
  }

  protected runFrame(): void {
    if (!this.openFrame(FRAME)) {
      this.asic.beginFrame(this.frameNumber);
      this.diskAccess = this.keyboardRead = this.speakerChanged = false;
      this.sound.active = this.cassette.sampled = false;
    }
    this.portWatchHit = this.memWatchHit = null;
    const cpu = this.cpu;
    while (cpu.tStates < this.frameEndT) {
      if (this.checkStops(cpu.pc)) {
        this.advanceMedia();
        this.advanceSound(this.frameTime);
        this.asic.flush(this.frameTime);
        this.midFrame = this.needsDisplay = true;
        return;
      }
      if (this.keyboard.breakPending) {
        this.keyboard.breakPending = false;
        cpu.nmi();
        continue;
      } else if (cpu.iff1 && this.asic.status(this.frameTime) !== 31) {
        if (cpu.interrupt()) continue;
      }
      this.beforeInsn(cpu.pc);
      cpu.step();
      if (this.afterInsn()) {
        this.advanceMedia();
        this.advanceSound(this.frameTime);
        this.asic.flush(this.frameTime);
        this.midFrame = this.needsDisplay = true;
        return;
      }
    }
    this.advanceMedia();
    this.asic.flush(FRAME);
    this.sound.finishFrame((this.asic.border >> 4) & 1, this.speedMultiplier !== 1 || this.loadingTurbo);
    this.needsDisplay = true;
  }
}
