import type { MachineTraceMode } from '@/machines/machine.ts';
import { TraceEngine, formatIoSummary, tallyAccess, type IoTally } from '@/debug/trace.ts';

interface TraceCpu {
  readonly pc: number;
  read(addr: number): number;
  write(addr: number, value: number): void;
}

/** What a machine hands its trace engine: its CPU and its address space.
 *  Both are read at each use, so a machine may replace either. */
export interface MemoryTraceHost<Cpu extends TraceCpu> {
  readonly cpu: Cpu;
  readonly memory: { readByte(addr: number): number; peekByte?(addr: number): number };
}

/** An inclusive address range of memory-mapped hardware. */
export type IoWindow = readonly [lo: number, hi: number];

export interface MemoryTraceOptions {
  /** The machine's memory-mapped I/O: the portio tally counts accesses here. */
  io: readonly IoWindow[];
  /** Where a read through `readByte` has side effects, for a machine with no
   *  side-effect-free `peekByte`: the trace never reads there (default: `io`). */
  noRead?: readonly IoWindow[];
  /** A short name for an I/O address in the portio summary ('' for none). */
  ioLabel?: (addr: number) => string;
  /** Line cap (default `TRACE_MAX_LINES`). */
  maxLines?: number;
}

function inWindows(windows: readonly IoWindow[], addr: number): boolean {
  for (const [lo, hi] of windows) if (addr >= lo && addr <= hi) return true;
  return false;
}

/** Shared 16-bit address space and memory-mapped I/O tracing for 8-bit CPUs. */
export abstract class MemoryMappedTrace<Cpu extends TraceCpu> extends TraceEngine {
  private readTally: IoTally | null = null;
  private writeTally: IoTally | null = null;
  private readonly io: readonly IoWindow[];
  private readonly noRead: readonly IoWindow[];
  private readonly labelFor: (addr: number) => string;

  constructor(protected readonly host: MemoryTraceHost<Cpu>, options: MemoryTraceOptions) {
    super(options.maxLines);
    this.io = options.io;
    this.noRead = options.noRead ?? options.io;
    this.labelFor = options.ioLabel ?? (() => '');
  }

  supports(mode: string): mode is MachineTraceMode {
    return mode === 'full' || mode === 'portio';
  }

  /** `addr` lies in the machine's I/O window. */
  inIo(addr: number): boolean {
    return inWindows(this.io, addr);
  }

  /** A byte of the address space, read without side effects: through the
   *  machine's peek where it has one, else never where a read has side
   *  effects (-1). */
  protected peek(addr: number): number {
    addr &= 0xFFFF;
    const m = this.host.memory;
    if (m.peekByte) return m.peekByte(addr);
    return inWindows(this.noRead, addr) ? -1 : m.readByte(addr);
  }

  protected begin(mode: MachineTraceMode): void {
    if (mode === 'portio') {
      this.readTally = new Map();
      this.writeTally = new Map();
      this.installTap();
    }
  }

  before(): void {
    const pc = this.host.cpu.pc;
    this.insnPc = pc;
    if (this.mode === 'full') this.captureFull(pc);
  }

  protected abstract captureFull(pc: number): void;

  protected ioSummary(): string {
    const out = formatIoSummary('=== I/O Access Summary ===',
      [['READ', this.readTally], ['WRITE', this.writeTally]], this.labelFor);
    this.readTally = null;
    this.writeTally = null;
    return out;
  }

  /** Wrap the CPU's bus callbacks for the length of a portio trace: each
   *  access inside the I/O window is counted, then forwarded unchanged. */
  private installTap(): void {
    const cpu = this.host.cpu;
    const read = cpu.read;
    const write = cpu.write;
    const tapRead = (addr: number): number => {
      const v = read(addr);
      if (this.inIo(addr & 0xFFFF)) tallyAccess(this.readTally!, addr & 0xFFFF, this.insnPc, v & 0xFF);
      return v;
    };
    const tapWrite = (addr: number, val: number): void => {
      if (this.inIo(addr & 0xFFFF)) tallyAccess(this.writeTally!, addr & 0xFFFF, this.insnPc, val & 0xFF);
      write(addr, val);
    };
    cpu.read = tapRead;
    cpu.write = tapWrite;
    this.setTap(() => {
      if (cpu.read === tapRead) cpu.read = read;
      if (cpu.write === tapWrite) cpu.write = write;
    });
  }
}
