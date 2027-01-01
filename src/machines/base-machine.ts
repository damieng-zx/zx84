/**
 * BaseMachine — the driver scaffolding shared by every emulated computer.
 *
 * The Spectrum and the CPC have completely different video, memory, and I/O, but
 * they share the same *driver*: the requestAnimationFrame loop, wall-clock frame
 * pacing, audio back-pressure, turbo batching, the start/stop/destroy lifecycle,
 * the headless tick()/runUntil() helpers, and the debug-surface fields the MCP
 * server reads. That scaffolding used to exist as two near-identical copies that
 * drifted independently; it lives here once.
 *
 * Each machine supplies only the parts that genuinely differ, via these hooks:
 *   - runFrame()       — execute + render one video frame (ULA per-pixel vs the
 *                        CPC's per-scanline CRTC engine)
 *   - framePixels()    — the RGBA buffer the frame was drawn into. The base
 *                        uploads it, or with frame blend on (see
 *                        setFrameBlend) its blend with the frame before.
 *   - inTurbo()        — whether the turbo / fast-load batch path is engaged
 *   - runTurboBurst()  — execute one turbo batch within a wall-clock budget.
 *                        The default runs frames for the budget; the Spectrum
 *                        overrides it to swap in fast timing and skip renders.
 *                        Turbo is driven by a MessageChannel pump (not rAF) so
 *                        it isn't capped at the vsync rate.
 *   - exitTurbo()      — restore per-frame state when leaving turbo. No-op by
 *                        default; the Spectrum restores timing accuracy.
 *
 * A machine does not extend this class directly. It extends the base for its
 * CPU family (machines/shared/z80-machine-base.ts, m6502-machine-base.ts),
 * which answers the seams that read the CPU (cpuCycles, stackPointer, cpuPc,
 * interruptedPc) once for the family. What is left to the machine is in
 * docs/adding-a-machine.md.
 */

import type { Audio } from '@/audio.ts';
import type { EqualizerSettings } from '@/equalizer.ts';
import type { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { HardwareColors, Recolor } from '@/display/recolor.ts';
import { BEAM_IO, BEAM_IRQ, type BeamInfo, type BeamLog, type BeamPos } from '@/debug/beam-log.ts';
import type { StopKind, StopReason } from '@/debug/stop-reason.ts';
import { IDLE_TRACER, type MachineTracer } from '@/debug/trace.ts';
import type { AudioChannel, MachineDescriptor, MachineTraceMode, NoteHistory } from '@/machines/machine.ts';
import { FrameBlender } from '@/machines/shared/frame-blend.ts';
import { NoteLog } from '@/machines/shared/note-log.ts';

/** Interrupts the interrupt log keeps open at once (see `noteInterrupt`). */
const MAX_OPEN_INTERRUPTS = 16;

/** A watched address range. */
export interface MemWatchpoint {
  start: number;
  end: number;
  mode: 'read' | 'write' | 'rw';
  /** `'break'` stops the run at the first access (the default); `'log'`
   *  records every access in the beam log and carries on. */
  action?: 'break' | 'log';
  /** A log watchpoint records only accesses of these values. */
  values?: number[];
}

interface SampleRateAwareAudioChip {
  setSampleRate(sampleRate: number): void;
}

/** rAF-independent default frame rate: 50 Hz (machines override {@link BaseMachine.frameHz}). */
const DEFAULT_FRAME_HZ = 50;
/** Per-burst budget for the turbo pump (ms). Each burst runs frames for this
 *  long, then yields (via postMessage) so input and the rAF render get
 *  serviced before the next burst re-arms. Larger = more throughput, but
 *  coarser input latency. The pump re-fires near-instantly, so the duty cycle
 *  is ~budget/(budget+yield) — close to 100%, vs the old rAF path's ~70%. */
const TURBO_PUMP_BUDGET_MS = 8;
/** Audio back-pressure target, in frames of buffered samples. */
const TARGET_BUFFER_FRAMES = 3;
/** Low-water mark, in frames of buffered samples, below which a frame runs
 *  immediately regardless of wall-clock pacing (see runPacedFrames). A real
 *  frame produces slightly fewer samples than the worklet consumes per
 *  nominal frame (e.g. the 48K's true 50.08 Hz vs the assumed flat 50 Hz —
 *  958.47 samples/frame vs 960 consumed, about -0.16%), so pacing purely on
 *  wall-clock time lets that drift accumulate into periodic underruns (the
 *  worklet zero-fills, an audible ~10-sample gap roughly every 100 ms). This
 *  gives the buffer a chance to catch back up before it actually runs dry,
 *  rather than only ever being throttled down once it's already full. */
const LOW_BUFFER_FRAMES = 1;
function samplesPerFrame(sampleRate: number, frameHz: number): number { return Math.round(sampleRate / frameHz); }

const NO_CHANNELS: readonly AudioChannel[] = [];

export abstract class BaseMachine {
  // ── Audio/video plumbing the driver needs (each machine supplies these) ──
  /** Nominal field rate (Hz) the wall-clock pacing and audio back-pressure run
   *  at. 50 Hz unless a machine (e.g. an NTSC MSX) says otherwise. */
  protected get frameHz(): number { return DEFAULT_FRAME_HZ; }
  get refreshHz(): number { return this.frameHz; }
  /** Machine's primary sample-generating chip (AY, SN76489, etc.). */
  protected abstract get audioChip(): SampleRateAwareAudioChip;
  abstract mixer: AudioMixer;
  abstract audio: Audio;
  abstract display: IScreenRenderer | null;

  // ── Debug surface (consumed by the MCP server) ───────────────────────────
  breakpoints = new Set<number>();
  breakpointHit = -1;
  portWatchpoints = new Set<number>();
  portWatchHit: { port: number; value: number; dir: 'in' | 'out' } | null = null;
  /** Watched address ranges. `action` is `'break'` (the default: stop at the
   *  first access) or `'log'` (record every access in the beam log and carry
   *  on); `values` limits a log watchpoint to writes of those values. */
  memWatchpoints: MemWatchpoint[] = [];
  memWatchHit: { addr: number; value: number; dir: 'read' | 'write' } | null = null;
  /** The ports in `portWatchpoints` that log to the beam log instead of
   *  stopping. They are also in `portWatchpoints`, which is what opens the
   *  machines' `size > 0` guard. */
  portLogPorts = new Set<number>();
  /** The pc of the instruction now executing, for a machine that wants
   *  watchpoint log entries to name it. Set before each step. */
  insnPc = 0;
  /** Record an access that falls in a memory watchpoint: the first break-mode
   *  hit is kept for the run to stop on, and every log-mode access goes in the
   *  beam log. Machines call this only while `memWatchpoints` is non-empty and
   *  no hit is pending, so the bus pays nothing when none are set. Public so
   *  a machine's `io.ts` wiring can share it. */
  recordMemWatch(addr: number, value: number, dir: 'read' | 'write'): void {
    for (const wp of this.memWatchpoints) {
      if (!((wp.mode === dir || wp.mode === 'rw') && addr >= wp.start && addr <= wp.end)) continue;
      if (wp.action === 'log') {
        this.logAccess(addr, value, dir === 'write', false, wp.values);
        continue;
      }
      this.memWatchHit = { addr, value, dir };
      return;
    }
  }
  /** Record a port access that hits a port watchpoint: a log port goes in the
   *  beam log; the first break-mode hit is kept for the run to stop on.
   *  Callers guard with `portWatchpoints.size > 0` so the port bus pays
   *  nothing otherwise. */
  recordPortWatch(port: number, value: number, dir: 'in' | 'out'): void {
    if (this.portLogPorts.size > 0 && this.portLogPorts.has(port)) {
      this.logAccess(port, value, dir === 'out', true);
      return;
    }
    if (this.portWatchHit === null && this.portWatchpoints.has(port)) {
      this.portWatchHit = { port, value, dir };
    }
  }
  /** Put one watched access in the beam log, stamped with the beam where the
   *  callback sees it. On a machine whose bus callbacks run before the
   *  instruction's cycles are counted (the 6502 core) it is queued instead and
   *  stamped after the step (see {@link deferAccessStamps}). `flags`: bit 0 =
   *  write/out, bit 1 = port space. */
  protected logAccess(addr: number, value: number, write: boolean, port: boolean, values?: number[]): void {
    const log = this.beamLog;
    if (log === null) return;
    if (values !== undefined && !values.includes(value)) return;
    if (this.deferAccessStamps && this.insnActive) {
      if (log.acceptsFrame(this.frameNumber)) this.accessQueue.push(addr, value, (write ? 1 : 0) | (port ? 2 : 0));
      return;
    }
    const pos = this.beam();
    if (pos === null) return;
    log.push(BEAM_IO, pos.frame, pos.t, this.insnPc, addr, value, (write ? 1 : 0) | (port ? 2 : 0));
  }
  /** Called before each instruction with its pc; returning true stops the run.
   *  `resume` is true for the first instruction after a trap stopped the run
   *  at this same pc, so the hook does not repeat what it did on the way in. */
  onTrap: ((pc: number, resume?: boolean) => boolean) | null = null;

  // ── Stop reasons and resuming (docs/beam-debug-mcp-spec.md P2) ───────────
  /** Why the last run stopped, or null if it ran to its end. Cleared when a
   *  run starts. */
  stopReason: StopReason | null = null;
  /** The pc a breakpoint or trap stopped at. The first instruction after it
   *  must not stop there again, or a resume would make no progress. -1 = none. */
  protected resumeSkipPc = -1;
  protected resumeSkipKind: 'breakpoint' | 'trap' = 'breakpoint';
  /** Record that the run is stopping, and why. A breakpoint or trap stop also
   *  sets `breakpointHit` and arms the skip-once for the resume. */
  protected markStop(kind: StopKind, pc: number, detail = ''): void {
    this.stopReason = { kind, pc, detail };
    if (kind === 'breakpoint' || kind === 'trap') {
      this.breakpointHit = pc;
      this.resumeSkipPc = pc;
      this.resumeSkipKind = kind;
    }
  }

  /** Stop at the first instruction boundary at or after this beam position
   *  (a run-to-beam request). Honoured only by a machine whose frame loop can
   *  stop and resume ({@link supportsBeamStops}); cleared when it fires. */
  beamTarget: { frame: number; t: number } | null = null;
  /** Whether {@link beamTarget} works on this machine: it reports a beam and
   *  its frame loop carries a stopped frame on instead of starting another. */
  supportsBeamStops(): boolean { return false; }
  /** The beam is at or past `target`. */
  protected beamReached(target: { frame: number; t: number }): boolean {
    const pos = this.beam();
    return pos !== null && (pos.frame > target.frame || (pos.frame === target.frame && pos.t >= target.t));
  }

  /**
   * The check a frame loop makes before each instruction: true when the run
   * must stop at `pc`, for a beam target, a breakpoint or a trap that asks to
   * break (and then `stopReason` says which). The first instruction after a
   * breakpoint or trap stop at the same pc is let through, or a resume would
   * stop again at once; a trap is told it is a resume so it does not log or
   * break a second time. A beam stop leaves that skip owed to the instruction
   * that runs next. Costs four compares when nothing is armed.
   */
  protected checkStops(pc: number): boolean {
    if (this.breakpoints.size === 0 && this.onTrap === null && this.resumeSkipPc < 0 &&
        this.beamTarget === null) return false;
    const target = this.beamTarget;
    if (target !== null && this.beamReached(target)) {
      this.beamTarget = null;
      this.markStop('beam', pc);
      return true;
    }
    let skipBreakpoint = false;
    let trapResume = false;
    if (this.resumeSkipPc >= 0) {
      if (pc === this.resumeSkipPc) {
        skipBreakpoint = true;
        trapResume = this.resumeSkipKind === 'trap';
      }
      this.resumeSkipPc = -1;
    }
    if (!skipBreakpoint && this.breakpoints.has(pc)) {
      this.markStop('breakpoint', pc);
      return true;
    }
    // A 6502's next step may enter an interrupt instead of running the
    // instruction at pc, which a trap there would report though it never runs.
    if (this.onTrap !== null && !this.interruptEntryPending() && this.onTrap(pc, trapResume)) {
      this.markStop('trap', pc);
      return true;
    }
    return false;
  }
  /** Something is armed that could stop the run part-way through a frame. */
  protected mayStop(): boolean {
    return this.breakpoints.size > 0 || this.onTrap !== null || this.beamTarget !== null ||
           this.memWatchpoints.length > 0 || this.portWatchpoints.size > 0;
  }
  /** The CPU's next step enters an interrupt instead of running the
   *  instruction at pc (the 6502 family base answers this; the others do not). */
  protected interruptEntryPending(): boolean { return false; }

  // ── Interrupt log (docs/beam-debug-mcp-spec.md 2a) ────────────────────────
  /** Record interrupt entries and ends in the beam log. A machine that sets
   *  its CPU's `onInterrupt` to {@link noteInterrupt} and calls
   *  {@link closeInterrupts} after each instruction supports it. */
  interruptLogging = false;
  /** Interrupts entered and not yet ended: sp, frame, t, cycle, handler, nmi
   *  (6 each; cycle is {@link cpuCycles} at entry, which the cost is measured
   *  from, so it is right across a frame boundary whatever the frame's length). */
  private readonly intStack: number[] = [];
  /** How many are open (read by the instruction loop as its cheap guard). */
  protected intOpen = 0;
  /** Whether this machine reports interrupts (see {@link interruptLogging}). */
  supportsInterruptLog(): boolean { return false; }
  /** The CPU's stack pointer, for pairing an interrupt's entry with its end. */
  protected stackPointer(): number { return 0; }
  /** The CPU's pc. */
  protected cpuPc(): number { return 0; }
  /** The pc an interrupt just taken will return to (the return address the CPU
   *  pushed), read off the stack. */
  protected interruptedPc(): number { return this.cpuPc(); }
  /** The CPU entered an interrupt whose handler starts at `handler`; `status`
   *  is whatever interrupt-status register the machine can say (NMIST/IRQST).
   *  Called from the core's `onInterrupt`, after the stack pushes, so the
   *  stack pointer is the one the interrupt's end is measured against. */
  protected noteInterrupt(handler: number, nmi: boolean, status = 0, extraFlags = 0): void {
    const log = this.beamLog;
    if (!this.interruptLogging || log === null) return;
    const pos = this.beam();
    if (pos === null) return;
    // A handler that abandons its stack (reloads SP and never returns) leaves
    // its entry open for good; past this depth the oldest is let go, so one
    // such program does not grow the stack or the per-step close check forever.
    if (this.intOpen >= MAX_OPEN_INTERRUPTS) {
      this.intStack.splice(0, 6);
      this.intOpen--;
    }
    const depth = this.intOpen;
    this.intStack.push(this.stackPointer(), pos.frame, pos.t, this.cpuCycles(), handler, nmi ? 1 : 0);
    this.intOpen++;
    log.push(BEAM_IRQ, pos.frame, pos.t, this.interruptedPc(), handler, status, (nmi ? 1 : 0) | extraFlags | (depth << 8));
  }
  /** Close the interrupts the CPU has returned from: the end of one is the
   *  first instruction boundary at which the stack pointer has risen back
   *  above its value at entry. Pairing by stack depth, not by return opcode,
   *  because a handler may end in `EI; RET` as the 48K ROM's does. */
  protected closeInterrupts(): void {
    const st = this.intStack;
    const log = this.beamLog;
    const sp = this.stackPointer();
    while (st.length > 0 && sp > st[st.length - 6]) {
      const nmi = st.pop()!, handler = st.pop()!, c0 = st.pop()!, t0 = st.pop()!, f0 = st.pop()!;
      st.pop();
      this.intOpen--;
      const pos = this.beam();
      if (!this.interruptLogging || log === null || pos === null) continue;
      const cost = this.cpuCycles() - c0;
      log.push(BEAM_IRQ, pos.frame, pos.t, this.cpuPc(), handler, cost, 2 | nmi | (this.intOpen << 8), f0, t0);
    }
  }
  /** Stop logging interrupts and forget any still open. */
  protected clearInterrupts(): void {
    this.intStack.length = 0;
    this.intOpen = 0;
  }

  // ── Beam seam and frame counter (docs/beam-debug-mcp-spec.md P1, P4) ─────
  /** The beam-stamped event ring. Null until a debugger arms it; every
   *  producer checks it before recording, so nothing is paid while it is off. */
  beamLog: BeamLog | null = null;
  /** The index of the frame in progress: the number of frames completed since
   *  reset. Only a machine that implements {@link beam} keeps it honest (it
   *  zeroes it on a cold reset). */
  frameNumber = 0;
  /** Set by a `runFrame` that returns before the frame is done (a stop in the
   *  middle of it) and cleared when a later call completes the frame, so the
   *  counter does not count the same frame twice. A machine whose `runFrame`
   *  always finishes the frame never sets it. */
  protected midFrame = false;
  /** Inside a `runFrame` call. */
  private inFrame = false;
  /** A reset happened inside the frame in progress (the Atari's autostart
   *  script cold-starts from inside `runFrame`): `stepFrame` leaves the zeroed
   *  counter alone instead of counting that frame. */
  private frameCountReset = false;
  /** A frame has started and not finished: either it is running now or it was
   *  stopped part-way. Between frames this is false. */
  protected get frameOpen(): boolean { return this.inFrame || this.midFrame; }
  /** Zero the frame counter, forget a frame a stop left open and any
   *  interrupts still open (cold reset). */
  protected resetFrameCount(): void {
    this.frameNumber = 0;
    this.midFrame = false;
    this.frameEndT = -1;
    this.clearInterrupts();
    if (this.inFrame) this.frameCountReset = true;
    this.frameBlender.reset();
  }
  /** Where the beam is: the frame in progress and the cycles since it started.
   *  Valid inside `runFrame` and between frames; between frames it is the next
   *  frame, a few cycles in. Null on a machine with no raster to report. A
   *  machine whose frames run on {@link openFrame}'s grid returns
   *  {@link gridBeam}. */
  beam(): BeamPos | null { return null; }
  /** The raster geometry `t` is measured in. */
  beamInfo(): BeamInfo | null { return null; }

  // ── Frame grid: the beam of a machine whose frame is a run of CPU cycles ──
  /** CPU cycle ({@link cpuCycles}) the frame in progress started at. */
  protected frameStartT = 0;
  /** CPU cycle the frame in progress ends at, which is where the next one
   *  starts; -1 before the first frame and after a reset. */
  protected frameEndT = -1;
  /** The CPU's cycle counter. A machine that uses {@link openFrame} returns
   *  its CPU's `tStates`. */
  protected cpuCycles(): number { return 0; }

  /**
   * Start the next frame, `cycles` long, or carry on the one a stop left open
   * (then `cycles` is not used and the frame keeps its end). Returns true when
   * carrying on: the caller skips the work it does once at the start of a
   * frame. Frames sit back to back on a fixed grid, so the overshoot of an
   * instruction that crosses the end of one belongs to the next and the raster
   * does not drift; the grid is re-anchored to now when the clock has left it
   * (a reset, a loaded snapshot, a long raw debugger step), at `anchor` when
   * given (a machine whose raster is a function of the cycle count, such as
   * the Apple II's, passes the start of the raster frame now is in) or else at
   * now.
   *
   * The caller runs instructions while `cpuCycles() < frameEndT`, and a stop
   * that leaves before then sets `midFrame` and returns without the frame's
   * end-of-frame work; the next call lands here and carries on.
   */
  protected openFrame(cycles: number, anchor?: number): boolean {
    if (this.midFrame) {
      this.midFrame = false;
      return true;
    }
    const now = this.cpuCycles();
    let start = this.frameEndT;
    if (start < 0 || now < start || now - start >= cycles) start = anchor ?? now;
    this.frameStartT = start;
    this.frameEndT = start + cycles;
    return false;
  }

  /** {@link beam} for a machine that runs its frames through {@link openFrame}.
   *  Between frames it is the next frame, measured from where it will start. */
  protected gridBeam(): BeamPos {
    const now = this.cpuCycles();
    let start = this.frameStartT;
    if (!this.frameOpen) {
      const end = this.frameEndT;
      start = end < 0 || now < end || now - end >= end - this.frameStartT ? now : end;
    }
    return { frame: this.frameNumber, t: now - start };
  }

  // ── Watched accesses on a CPU that counts cycles after its bus accesses ──
  /** Set by the base for a CPU whose core makes an instruction's bus accesses
   *  before it counts the instruction's cycles (the 6502 family base): a logged
   *  access is queued while {@link insnActive} and stamped with its own cycle
   *  of the instruction by {@link flushAccesses} after the step. */
  protected deferAccessStamps = false;
  /** Inside the CPU step of the instruction at {@link insnPc}. */
  protected insnActive = false;
  /** {@link cpuCycles} when the instruction in progress started. */
  protected insnStartT = 0;
  /** Queued accesses of the instruction in progress: addr, value, flags. */
  protected readonly accessQueue: number[] = [];
  /** The step in progress enters an interrupt (and so runs no instruction). */
  private insnEntersInterrupt = false;
  /** The byte at `addr` without side effects, for reading the opcode of a
   *  queued access's instruction. A CPU family base whose memory has a
   *  side-effect-free read answers with it; -1 says the opcode is not known. */
  protected peekOpcode(_addr: number): number { return -1; }
  /** The cycle (1 = the first) of an instruction of `cycles` cycles, starting
   *  at `pc` with this `opcode`, on which a bus access to `addr` falls, for
   *  {@link flushAccesses}. A family base works it out from the opcode; with
   *  nothing to go on here, the access takes the instruction's last cycle. */
  protected busAccessCycle(_opcode: number, _pc: number, _addr: number, _write: boolean, cycles: number): number {
    return cycles;
  }

  // ── Execution trace ───────────────────────────────────────────────────────
  /** The machine's trace engine (its CPU family's `debug/<family>/trace.ts`).
   *  {@link beforeInsn} and {@link afterInsn} feed it, each behind one check
   *  of `active`, so it costs nothing while no trace runs; a machine whose
   *  loop does not use them calls `before()`/`after()` the same way. */
  protected tracer: MachineTracer = IDLE_TRACER;
  /** Start a trace in `mode`; a mode the engine does not offer is ignored. */
  startTrace(mode: string = 'full'): void {
    if (this.tracer.supports(mode)) this.tracer.start(mode);
  }
  /** Stop the trace and return its text ('' when none ran). */
  stopTrace(): string { return this.tracer.stop(); }
  /** The trace engine is capturing (the frame probe's `tracingActive`). */
  get traceActive(): boolean { return this.tracer.active; }
  /** The mode of the trace started and not yet stopped, or null. */
  traceSession(): MachineTraceMode | null { return this.tracer.session; }

  /** Call right before the CPU steps the instruction at `pc` (after
   *  {@link checkStops}). Names the instruction for watchpoint log entries and,
   *  on a machine that defers access stamps, notes where it starts. */
  protected beforeInsn(pc: number): void {
    this.insnPc = pc;
    if (this.tracer.active) this.tracer.before();
    if (this.deferAccessStamps) {
      this.insnActive = true;
      this.insnStartT = this.cpuCycles();
      this.insnEntersInterrupt = this.memWatchpoints.length > 0 && this.interruptEntryPending();
    }
  }

  /** Call right after the CPU step that {@link beforeInsn} began: closes the
   *  interrupts it returned from, stamps the accesses it queued, and returns
   *  true when a break-mode watchpoint fired during it. The loop then stops
   *  with the frame open, after whatever it does once per instruction (taking
   *  a pending interrupt), so a resume carries on exactly; {@link stepFrame}
   *  records the stop at the pc the loop left the CPU at. */
  protected afterInsn(): boolean {
    if (this.tracer.active) this.tracer.after();
    if (this.intOpen > 0) this.closeInterrupts();
    if (this.insnActive) {
      this.insnActive = false;
      if (this.accessQueue.length > 0) this.flushAccesses(this.insnEntersInterrupt);
    }
    return this.memWatchHit !== null || this.portWatchHit !== null;
  }

  /** Stamp the accesses queued during the instruction that just ran (opcode
   *  at {@link insnPc}, started at {@link insnStartT}) with the cycle each
   *  fell on, and put them in the beam log. `interruptEntry`: the step entered
   *  an interrupt and ran no instruction, so every access takes its last cycle. */
  protected flushAccesses(interruptEntry = false): void {
    const q = this.accessQueue;
    const log = this.beamLog;
    const pos = log !== null ? this.beam() : null;
    if (log !== null && pos !== null) {
      const cycles = this.cpuCycles() - this.insnStartT;
      // The step's start, measured in the frame the beam is in now (an
      // instruction that crosses into the next frame stamps from there).
      const startT = pos.t - cycles;
      const opcode = interruptEntry ? -1 : this.peekOpcode(this.insnPc);
      for (let i = 0; i < q.length; i += 3) {
        const flags = q[i + 2];
        const cycle = opcode < 0 ? cycles : this.busAccessCycle(opcode, this.insnPc, q[i], (flags & 1) !== 0, cycles);
        log.push(BEAM_IO, pos.frame, startT + cycle - 1, this.insnPc, q[i], q[i + 1], flags);
      }
    }
    q.length = 0;
  }
  /** Run one frame, or the rest of one that was stopped, and count it. Every
   *  place that runs a frame goes through here. */
  protected stepFrame(): void {
    this.inFrame = true;
    this.audio.beginFrame();
    try {
      this.runFrame();
    } finally {
      this.audio.endFrame();
      this.inFrame = false;
    }
    if (this.frameCountReset) this.frameCountReset = false;
    else if (!this.midFrame) this.frameNumber++;
    if (this.noteLog && !this.midFrame) this.mixer.logNotes(this.noteLog);
    if (this.frameBlendOn && !this.midFrame && !this.blendDeferred) this.pushBlend();
    // A watchpoint the loop stopped on (see afterInsn), where it stopped.
    if (this.stopReason === null && (this.memWatchHit !== null || this.portWatchHit !== null)) {
      this.markStop(this.portWatchHit !== null ? 'port' : 'watch', this.cpuPc());
    }
  }

  /**
   * Run the rest of a frame a stop left part-way, with every breakpoint, trap,
   * watchpoint and beam target set aside, so the machine is between frames
   * afterwards: a snapshot is taken there, and its restore carries on from the
   * next frame. The skip a breakpoint or trap stop owes is given back first,
   * so none is left pending when the run resumes. No-op between frames.
   */
  protected completeFrame(): void {
    if (!this.midFrame) return;
    const { breakpoints, onTrap, beamTarget, memWatchpoints, portWatchpoints } = this;
    this.breakpoints = new Set();
    this.onTrap = null;
    this.beamTarget = null;
    this.memWatchpoints = [];
    this.portWatchpoints = new Set();
    this.memWatchHit = null;
    this.portWatchHit = null;
    this.resumeSkipPc = -1;
    try {
      this.stepFrame();
    } finally {
      this.breakpoints = breakpoints;
      this.onTrap = onTrap;
      this.beamTarget = beamTarget;
      this.memWatchpoints = memWatchpoints;
      this.portWatchpoints = portWatchpoints;
      // Nothing the completed frame saw is a stop the user asked for.
      this.memWatchHit = null;
      this.portWatchHit = null;
    }
  }

  onStatus: ((msg: string) => void) | null = null;
  onFrame: (() => void) | null = null;
  onScreenChange: (() => void) | null = null;

  // ── Frame-loop / lifecycle state ─────────────────────────────────────────
  /** Turbo mode: run as many frames as fit in the per-rAF budget. */
  turbo = false;
  /** Requested wall-clock speed. `null` selects the uncapped turbo pump. */
  speedMultiplier: number | null = 1;
  protected running = false;
  protected starting = false;
  protected startGen = 0;
  private destroyed = false;
  protected rafId = 0;
  /** Turbo pump: drives turbo execution off a MessageChannel postMessage loop
   *  instead of rAF, so it isn't capped at the vsync rate nor penalised for
   *  overrunning a frame deadline. Created lazily on first turbo entry. */
  private turboChannel: MessageChannel | null = null;
  private turboPumpQueued = false;
  /** Wall-clock frame pacing (governs speed regardless of rAF rate). */
  protected lastFrameTime = 0;
  protected frameTimeAccum = 0;
  /** Whether a fresh frame is waiting to be uploaded to the display. */
  protected needsDisplay = true;

  // ── Frame blend ──────────────────────────────────────────────────────────
  /** Each finished frame blended with the one before (the Display pane's
   *  frame-blend setting); see machines/shared/frame-blend.ts. The machine's
   *  own buffer stays the true frame: only what is shown changes. */
  private readonly frameBlender = new FrameBlender();
  private frameBlendOn = false;
  /** Inside a turbo burst, whose frames may not all be drawn (the Spectrum
   *  skips the work): none is folded in one by one, and the pump blends the
   *  burst's last two frames when it ends. */
  private blendDeferred = false;

  /** Turn frame blend on or off. The change shows at once, paused or not:
   *  the frame on screen is the first of the blend. */
  setFrameBlend(on: boolean): void {
    if (on === this.frameBlendOn) return;
    this.frameBlendOn = on;
    this.pictureChanged();
  }

  /** The picture was changed without running a frame: show it as it now is.
   *  A blend would go on showing the frames it was made from. */
  protected pictureChanged(): void {
    this.frameBlender.reset();
    if (this.frameBlendOn && !this.midFrame) this.pushBlend();
    this.needsDisplay = true;
  }

  private recolor: Recolor | null = null;

  setRecolor(recolor: Recolor | null): void {
    if (recolor === this.recolor) return;
    this.recolor = recolor;
    this.pictureChanged();
  }

  // ── Colour map ───────────────────────────────────────────────────────────
  /** See `Machine.hardwareColors`. */
  get hardwareColors(): HardwareColors | undefined { return undefined; }
  /** The colours the Color map setting changes: `hardwareColors`, except on a
   *  machine that has a colour map as well as a programmable palette. */
  protected get mappedColors(): HardwareColors | undefined { return this.hardwareColors; }
  /** Whether the picture shown is drawn in `mappedColors`. A machine that can
   *  also show one drawn in other colours says so while it does. */
  protected get drawnInMappedColors(): boolean { return true; }

  /** `mappedColors` as they were when last looked at. */
  private colorsInUse: Uint32Array | null = null;
  /** The last picture recoloured: as it was drawn, and as it was left. */
  private held: { drawn: Uint32Array; colors: Uint32Array; shown: Uint32Array } | null = null;

  refreshColors(): boolean {
    const before = this.colorsInUse;
    // A copy, as some machines change the table they hand out.
    const now = Uint32Array.from(Array.from(this.mappedColors ?? []).flat());
    this.colorsInUse = now;
    if (!before || before.length !== now.length || before.every((c, i) => c === now[i])) return false;
    if (!this.drawnInMappedColors) return true;

    const bytes = this.framePixels();
    const frame = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2);
    // While it is the same picture, start again from what was drawn: a colour
    // map that shows two colours alike has lost which was which.
    let { held } = this;
    if (!held || held.shown.length !== frame.length || !held.shown.every((c, i) => c === frame[i])) {
      held = { drawn: frame.slice(), colors: before, shown: frame };
    }
    const to = new Map<number, number>();
    held.colors.forEach((c, i) => { if (c !== 0 && !to.has(c)) to.set(c, now[i]); });
    const { drawn } = held;
    for (let i = 0; i < drawn.length; i++) frame[i] = to.get(drawn[i]) ?? drawn[i];
    this.held = { ...held, shown: frame.slice() };
    this.pictureChanged();
    return true;
  }

  /** Fold the finished frame into the blend. A loaded palette goes on first:
   *  mixing two colours makes one that is in neither palette. */
  private pushBlend(): void {
    const frame = this.framePixels();
    this.frameBlender.push(this.recolor?.apply(frame) ?? frame);
  }

  /** Upload the picture shown. The display puts a loaded palette on anything
   *  but a blend, which has it already. */
  private uploadPicture(display: IScreenRenderer): void {
    const picture = this.displayPixels();
    display.updateTexture(picture, picture !== this.framePixels());
  }

  /** The RGBA picture shown: the frame as drawn, or with frame blend on, the
   *  last two frames blended. Stopped part-way through a frame it is the frame
   *  as drawn, so stepping shows the beam's progress. */
  displayPixels(): Uint8Array {
    const frame = this.framePixels();
    if (!this.frameBlendOn || this.midFrame) return frame;
    return this.frameBlender.outputFor(frame) ?? frame;
  }

  // ── Hooks each machine implements ────────────────────────────────────────
  /** Execute + render exactly one video frame. */
  protected abstract runFrame(): void;
  /** The RGBA buffer to upload to the display. */
  protected abstract framePixels(): Uint8Array;
  /** Whether the turbo / fast-load batch path is currently engaged. */
  protected abstract inTurbo(): boolean;
  protected setStatus(msg: string): void { if (this.onStatus) this.onStatus(msg); }

  /** Live AudioContext once audio is initialised (drive-sound synth attach). */
  get audioContext(): AudioContext | null { return this.audio.ctx; }
  /** Pre-volume output nodes (spectrum analyzer tap). */
  get audioOutput(): AudioNode | null { return this.audio.output; }
  get audioMix(): AudioNode | null { return this.audio.mix; }
  setEqualizer(settings: EqualizerSettings): void { this.audio.setEqualizer(settings); }

  abstract readonly descriptor: MachineDescriptor;
  splitAudioChannels(on: boolean): void {
    if (on === this.audioSplit) return;
    this.audioSplit = on;
    this.mixer.splitChannels(on, this.hasSpeaker());
    if (!on) this.audio.openChannels(0);
  }
  private audioSplit = false;
  get audioChannels(): readonly AudioChannel[] {
    return (this.audio.output?.numberOfOutputs ?? 0) > 1 ? this.mixer.channelList(this.hasSpeaker()) : NO_CHANNELS;
  }
  get tellsNotes(): boolean { return this.mixer.tellsNotes; }
  private noteLog: NoteLog | null = null;
  get noteHistory(): NoteHistory | null { return this.noteLog; }
  followNotes(on: boolean): void {
    if (on !== (this.noteLog !== null)) this.noteLog = on ? new NoteLog() : null;
  }
  /** Asked every display frame, and a descriptor may be built on demand. */
  private speakerKnown: boolean | null = null;
  private hasSpeaker(): boolean {
    if (this.speakerKnown === null) {
      const { beeper, soundDevices } = this.descriptor.ui;
      this.speakerKnown = beeper || (soundDevices ?? []).some(d => d.id === 'beeper');
    }
    return this.speakerKnown;
  }

  /** Unlock the AudioContext on a user gesture without starting the
   *  frame loop (browsers require a gesture before audio may run). No-op once
   *  audio is already running. */
  initAudio(): void {
    // Audio.running means the output pipeline exists, not that autoplay has
    // allowed its context to run. init() resumes an existing suspended context.
    if (!this.destroyed && this.audio.ctx?.state !== 'running') void this.audio.init();
  }

  setSpeedMultiplier(multiplier: number | null): void {
    this.speedMultiplier = multiplier;
    this.turbo = multiplier === null;
    // Do not carry pacing debt across a speed change.
    this.lastFrameTime = performance.now();
    this.frameTimeAccum = 0;
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    if (this.destroyed || this.running || this.starting) return;
    this.starting = true;
    const gen = ++this.startGen;

    // Headless hosts (the MCP server, Node tests) have no AudioContext: skip
    // the audio pipeline. Frames are driven manually via tick()/runUntil().
    if (typeof AudioContext !== 'undefined') await this.audio.init();

    // Bail if stop() ran, or a newer start() superseded us, while awaiting.
    if (!this.starting || gen !== this.startGen) return;
    this.starting = false;

    this.mixer.init(this.audio.sampleRate);
    this.audioChip.setSampleRate(this.audio.sampleRate);

    this.running = true;
    this.lastFrameTime = performance.now();
    this.frameTimeAccum = 0;
    // The rAF loop stays alive across pause/resume, so only start it once.
    // Headless there is no rAF: nothing schedules frames autonomously.
    if (!this.rafId && typeof requestAnimationFrame !== 'undefined') {
      this.rafId = requestAnimationFrame(this.frameLoop);
    }
    this.setStatus('Running');
  }

  stop(): void {
    this.starting = false; // cancel a pending async start
    this.running = false;
    // The rAF loop keeps running so the display stays alive (noise animates,
    // setting changes take effect immediately). Only destroy() cancels it.
  }

  destroy(): void {
    this.destroyed = true;
    this.stop();
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = 0; }
    if (this.turboChannel) {
      this.turboChannel.port1.onmessage = null;
      this.turboChannel.port1.close();
      this.turboChannel.port2.close();
      this.turboChannel = null;
      this.turboPumpQueued = false;
    }
    this.audio.destroy();
  }

  /** Run one frame (headless / test harness). */
  tick(): void {
    this.breakpointHit = -1;
    this.portWatchHit = null;
    this.memWatchHit = null;
    this.stopReason = null;
    this.stepFrame();
  }

  /** Run up to maxFrames, stopping early on a breakpoint/watchpoint hit. */
  runUntil(maxFrames: number): number {
    this.breakpointHit = -1;
    this.portWatchHit = null;
    this.memWatchHit = null;
    this.stopReason = null;
    for (let i = 0; i < maxFrames; i++) {
      this.stepFrame();
      if (this.breakpointHit >= 0 || this.portWatchHit !== null || this.memWatchHit !== null ||
          this.stopReason !== null) return i + 1;
    }
    return maxFrames;
  }

  // ── rAF driver ───────────────────────────────────────────────────────────

  private frameLoop = (): void => {
    if (this.running) {
      const now = performance.now();
      if (this.inTurbo()) {
        // Turbo execution is driven by the MessageChannel pump (decoupled from
        // vsync — see ensureTurboPump). The rAF loop only renders the latest
        // frame and runs the per-frame UI upkeep at the display's refresh rate.
        // Do NOT clear breakpointHit here: a hit raised inside the pump must
        // survive until onFrame() below pauses the machine.
        this.ensureTurboPump();
      } else {
        this.breakpointHit = -1;
        this.exitTurbo();
        this.runPacedFrames(now);
      }

      const display = this.needsDisplay ? this.display : null;
      this.needsDisplay = false;
      const before = display?.submissionId;
      if (display && before !== undefined && display.needsRefresh === false) {
        // TEXT can blank glyphs and submit the final picture in onFrame.
        // Fall back to the normal (possibly blended) picture if it didn't,
        // e.g. no matches, no overlay or a throttled turbo callback.
        this.onFrame?.();
        if (display.submissionId === before) this.uploadPicture(display);
      } else {
        // Keep both inputs for temporal effects such as persistence and noise.
        if (display) this.uploadPicture(display);
        this.onFrame?.();
      }
    } else if (this.display && (this.needsDisplay || this.display.needsRefresh !== false)) {
      // Paused: a step, a settings change or an animated screen can still need a draw.
      this.uploadPicture(this.display);
      this.needsDisplay = false;
    }

    this.rafId = requestAnimationFrame(this.frameLoop);
  };

  /** Wall-clock paced execution: catch up at {@link frameHz}, throttled by audio buffer
   *  at the high end (TARGET_BUFFER_FRAMES) and allowed to run ahead of
   *  wall-clock pacing at the low end (LOW_BUFFER_FRAMES) so small, steady
   *  sample-rate drift can't starve the audio worklet. */
  protected runPacedFrames(now: number): void {
    const multiplier = this.speedMultiplier ?? 1;
    if (multiplier <= 0) {
      this.lastFrameTime = now;
      this.frameTimeAccum = 0;
      return;
    }
    const nominalPeriod = 1000 / this.frameHz;
    const framePeriod = nominalPeriod / multiplier;
    this.frameTimeAccum = Math.min(
      this.frameTimeAccum + (now - this.lastFrameTime),
      Math.max(nominalPeriod * 3, framePeriod * 3),
    );
    this.lastFrameTime = now;

    const audioPacing = multiplier === 1
      && this.audio.ctx !== null && this.audio.ctx.state === 'running';
    const perFrame = samplesPerFrame(this.audio.sampleRate, this.frameHz);
    // The fallback consumes 4096 samples in one main-thread callback, unlike
    // the worklet's 128-sample quanta. Keep a full callback plus pacing slack
    // queued, and leave room for the final frame's overshoot in the ring.
    const blockSize = this.audio.outputBlockSize;
    const targetSamples = Math.min(
      this.audio.bufferCapacity - perFrame,
      Math.max(perFrame * TARGET_BUFFER_FRAMES, blockSize + perFrame * 2),
    );
    const lowWaterSamples = Math.min(targetSamples, Math.max(perFrame * LOW_BUFFER_FRAMES, blockSize));
    const maxFrames = Math.max(2, Math.ceil(multiplier * 2));

    let framesRun = 0;
    while (framesRun < maxFrames) {
      const bufferedSamples = audioPacing ? this.audio.bufferedSamples() : 0;
      if (audioPacing && bufferedSamples >= targetSamples) break;
      // Below the low-water mark, run a frame immediately even if wall-clock
      // time hasn't caught up yet — the buffer is at real risk of underrun
      // before the next naturally-paced frame would arrive (see
      // LOW_BUFFER_FRAMES). Otherwise, stick to normal wall-clock pacing.
      const catchingUp = audioPacing && bufferedSamples < lowWaterSamples;
      if (this.frameTimeAccum < framePeriod && !catchingUp) break;
      this.stepFrame();
      this.frameTimeAccum = Math.max(0, this.frameTimeAccum - framePeriod);
      framesRun++;
      if (this.breakpointHit >= 0) break;
    }
  }

  /**
   * Run one turbo batch: execute frames for `budgetMs` of wall-clock (or until a
   * breakpoint hits). Called repeatedly by the turbo pump, which controls the
   * cadence — so this no longer sizes itself to the rAF interval. The chosen
   * render path must leave `needsDisplay` set so the final frame is uploaded by
   * the rAF loop. The Spectrum overrides this to swap in fast (no-contention)
   * timing and skip intermediate renders.
   */
  protected runTurboBurst(budgetMs: number): void {
    const budgetEnd = performance.now() + budgetMs;
    do {
      this.stepFrame();
      if (this.breakpointHit >= 0) break;
    } while (performance.now() < budgetEnd);
    this.lastFrameTime = performance.now();
    this.frameTimeAccum = 0;
  }

  /** Ensure the turbo pump is scheduled. Idempotent — safe to call every rAF
   *  tick. Creates the MessageChannel lazily on first turbo entry. */
  private ensureTurboPump(): void {
    if (!this.turboChannel) {
      this.turboChannel = new MessageChannel();
      this.turboChannel.port1.onmessage = this.turboPump;
    }
    if (!this.turboPumpQueued) {
      this.turboPumpQueued = true;
      this.turboChannel.port2.postMessage(0);
    }
  }

  /** One turbo burst, then re-arm immediately. postMessage re-fires in well
   *  under a millisecond and isn't vsync-locked, so successive bursts use the
   *  main thread near-continuously (each burst still yields between runs, so
   *  input and the rAF render get serviced). Stops re-arming when turbo is
   *  released, the machine pauses, or a breakpoint hits — in the last case the
   *  hit is left set so the next rAF's onFrame() pauses the machine. */
  private turboPump = (): void => {
    this.turboPumpQueued = false;
    if (!this.running || !this.inTurbo()) return;
    this.breakpointHit = -1;
    this.blendDeferred = true;
    try {
      this.runTurboBurst(TURBO_PUMP_BUDGET_MS);
    } finally {
      this.blendDeferred = false;
    }
    if (this.breakpointHit >= 0) return;
    if (this.frameBlendOn && !this.midFrame) {
      // A blend pairs a frame with the one before it, and the burst's frames
      // went unblended (some never drawn): fold its last frame in and run one
      // more, so the pair shown is two consecutive frames and a picture that
      // flips every frame holds steady instead of beating at the burst rate.
      this.pushBlend();
      this.stepFrame();
      this.needsDisplay = true;
      if (this.breakpointHit >= 0) return;
    }
    this.ensureTurboPump();
  };

  /** Restore per-frame state when leaving turbo. No-op by default. */
  protected exitTurbo(): void {}
}
