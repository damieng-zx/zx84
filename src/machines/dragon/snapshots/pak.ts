/** PC-Dragon 32K snapshots. Unlike a CoCo Program Pak these contain
 * RAM and a stopped 6809. The DOS writer stores words little-endian.
 * Layout checked against PC-Dragon images and the 6809's big-endian
 * interrupt frames in their RAM. The compressed variant has three
 * configurable run markers and a longer DOS configuration trailer. */
import type { DragonMachine } from '../dragon-machine.ts';
import { NativeSnapshotService, type NativeStateSpec } from '@/machines/shared/native-state.ts';
import type { SnapshotApplyResult } from '@/machines/machine.ts';

const RAM_SIZE = 0x8000;

export function decodeDragonPak(bytes: Uint8Array) {
  const bad = () => new Error('Invalid or truncated PC-Dragon PAK');
  if (bytes.length < 4) throw bad();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const length = view.getUint16(0, true);
  const format = view.getUint16(2, true);
  if (!length || length > RAM_SIZE) throw bad();
  const ram = new Uint8Array(RAM_SIZE);
  let offset = 4;
  if (format === 0) {
    if (bytes.length !== offset + length + 65) throw bad();
    ram.set(bytes.subarray(offset, offset + length));
    offset += length;
  } else if (format === 0xFFF5) {
    if (bytes.length < 11 || view.getUint16(4, true) !== 0 || view.getUint16(6, true) !== 0x14) throw bad();
    const zero = bytes[8], ones = bytes[9], repeat = bytes[10];
    if (zero === ones || zero === repeat || ones === repeat) throw bad();
    offset = 11;
    const take = () => {
      if (offset >= bytes.length) throw bad();
      return bytes[offset++];
    };
    for (let i = 0; i < length;) {
      const code = take();
      if (code !== zero && code !== ones && code !== repeat) {
        ram[i++] = code;
        continue;
      }
      // A count of zero with the third marker escapes a literal marker.
      const end = i + take() + 1;
      if (end > length) throw bad();
      ram.fill(code === repeat ? take() : code === zero ? 0 : 255, i, end);
      i = end;
    }
    if (bytes.length !== offset + 457) throw bad();
  } else {
    throw new Error('Unsupported PC-Dragon PAK format');
  }

  // The first 33 bytes are a DOS filename. No host paths are opened.
  const r = offset + 33;
  const word = (n: number) => view.getUint16(r + n, true);
  const cpu = {
    pc: word(0), x: word(2), y: word(4), u: word(6), s: word(8),
    dp: bytes[r + 11], b: bytes[r + 12], a: bytes[r + 13], cc: bytes[r + 22],
  };
  const columns = bytes[r + 25], control = bytes[r + 26], video = bytes[r + 27];
  const start = word(28), end = word(30);
  if ((start & 511) || start >= end || end > RAM_SIZE) throw bad();
  const span = end - start;
  let mode: number;
  switch (span) {
    case 512: mode = 0; break;
    case 1024: mode = 1; break;
    case 1536: mode = 3; break;
    case 2048: mode = 2; break;
    case 3072: mode = (video & 0x70) === 0x50 ? 5 : 4; break;
    case 6144: mode = 6; break;
    default: throw bad();
  }
  return { ram, cpu, columns, control, video, sam: 0x4000 | (start >> 6) | mode };
}

export class DragonSnapshots extends NativeSnapshotService {
  constructor(private readonly dragon: DragonMachine, spec: NativeStateSpec) {
    super(spec, dragon, () => dragon.host);
  }

  override formats() {
    return [...super.formats(), { ext: '.pak', canSave: false }];
  }

  override async apply(data: Uint8Array, filename: string): Promise<SnapshotApplyResult> {
    if (!/\.pak$/i.test(filename)) return super.apply(data, filename);
    let state: ReturnType<typeof decodeDragonPak>;
    try {
      state = decodeDragonPak(data);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    const m = this.dragon;
    if (m.cartridgeName) return { ok: false, message: 'Eject the cartridge before loading a PC-Dragon PAK' };
    m.reset();
    m.memory.ram.fill(0);
    m.memory.ram.set(state.ram);
    // Reconstruct BASIC's PIA setup where the snapshot omits registers.
    // Write through the bus so video, DAC and motor pins follow the PIAs.
    const port = (addr: number, ddr: number, control: number, value: number) => {
      m.memory.writeByte(addr + 1, 0);
      m.memory.writeByte(addr, ddr);
      m.memory.writeByte(addr + 1, 0x04);
      m.memory.writeByte(addr, value);
      m.memory.writeByte(addr + 1, control & 0x3F);
    };
    port(0xFF00, 0, 0x34, 0);
    port(0xFF02, 0xFF, state.control, state.columns);
    port(0xFF20, 0xFE, 0x34, 0);
    port(0xFF22, 0xF8, 0x37, state.video);
    m.sam.reg = state.sam;
    Object.assign(m.cpu, state.cpu);
    m.cpu.nmiArmed = true;
    void m.start();
    return { ok: true, message: `Loaded PC-Dragon snapshot: ${filename}` };
  }
}
