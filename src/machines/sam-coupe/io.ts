import type { SamCoupeMachine } from './sam-coupe.ts';
import { FRAME, LINE, samColour } from './asic.ts';

// SPEN inactive. D7 sense remains provisional. The cassette supplies D6.
const IDLE_PINS = 0;

export function readPort(m: SamCoupeMachine, port: number, t: number): number {
  if ((port & 0xe8) === 0xe0) return m.diskPort(port, t)?.read(port & 3, (port >> 2) & 1) ?? 0xff;
  const time = t % FRAME;
  const { asic, memory, keyboard } = m;
  const high = (port >> 8) & 255;
  switch (port & 255) {
    case 0xf8: {
      const y = Math.floor(time / LINE) - 68;
      // HPEN continues into the lower border. Disk software waits for
      // row 192 before changing VMPR. The pre-picture level is provisional.
      if (high & 1) return y >= 0 ? y : 255;
      return ((time % LINE - 128) & 0xfc) | (asic.borderIndex & 1);
    }
    case 0xf9:
      m.keyboardRead = true;
      return asic.status(time) | (keyboard.scan(high) & 0xe0);
    case 0xfa: return memory.lmpr;
    case 0xfb: return memory.hmpr;
    case 0xfc: return asic.vmpr | 0x80;
    case 0xfe:
      m.keyboardRead = true;
      return IDLE_PINS | m.cassette.read(m.busTime(t)) | (keyboard.scan(high) & 31);
    case 0xff: return asic.readAttr(time);
    default: return 255;
  }
}

export function writePort(m: SamCoupeMachine, port: number, value: number, t: number): void {
  if ((port & 0xe8) === 0xe0) {
    m.diskPort(port, t)?.write(port & 3, (port >> 2) & 1, value);
    return;
  }
  const { asic, memory } = m;
  switch (port & 255) {
    case 0x80:
    case 0x81:
      memory.selectExternal(port & 1, value);
      break;
    case 0xf8:
      asic.flush(t);
      asic.palette[(port >> 8) & 15] = samColour(value);
      break;
    case 0xf9: asic.setLine(value, t % FRAME); break;
    case 0xfa: memory.page(value, memory.hmpr); break;
    case 0xfb:
      if ((memory.hmpr ^ value) & 0x60) asic.flush(t);
      memory.page(memory.lmpr, value);
      break;
    case 0xfc:
      asic.flush(t);
      asic.vmpr = value & 127;
      break;
    case 0xfe:
      if ((asic.border ^ value) & 0xa7) asic.flush(t);
      if ((asic.border ^ value) & 0x10) {
        m.advanceSound(t);
        m.speakerChanged = true;
      }
      if ((asic.border ^ value) & 8) m.cassette.recorder.observe((value >> 3) & 1, m.busTime(t));
      asic.border = value;
      break;
    case 0xff:
      m.advanceSound(t);
      if (port & 0x100) m.sound.saa.select(value);
      else m.sound.saa.write(value);
      break;
  }
}

export function wireBus(m: SamCoupeMachine): void {
  const { cpu, memory, asic } = m;
  cpu._contendAccurate = cpu.contend = () => {};
  cpu.read8 = addr => {
    addr &= 0xffff;
    if (memory.pages[addr >> 14] >= 0) cpu.tStates += asic.memoryWait(m.frameTime);
    const value = memory.readByte(addr);
    if (m.memWatchpoints.length && !m.memWatchHit) m.recordMemWatch(addr, value, 'read');
    return value;
  };
  cpu.write8 = (addr, value) => {
    addr &= 0xffff;
    const page = memory.pages[addr >> 14];
    if (page >= 0) {
      cpu.tStates += asic.memoryWait(m.frameTime);
      if (page === asic.page || (asic.mode >= 3 && page === asic.page + 1)) {
        asic.flush(m.frameTime + 3);
      }
    }
    memory.writeByte(addr, value);
    if (m.memWatchpoints.length && !m.memWatchHit) m.recordMemWatch(addr, value, 'write');
  };

  // The core calls OUT at request time and IN three T later. Align the end
  // of the four-T transaction to the next ASIC slot in both cases.
  cpu.portInHandler = port => {
    if ((port & 255) >= 0xf8) cpu.tStates += (7 - m.frameTime) & 7;
    const value = readPort(m, port, m.frameTime);
    if (m.portWatchpoints.size || m.portLogPorts.size) m.recordPortWatch(port, value, 'in');
    return value;
  };
  cpu.portOutHandler = (port, value) => {
    if ((port & 255) >= 0xf8) cpu.tStates += (4 - m.frameTime) & 7;
    writePort(m, port, value, m.frameTime + 4);
    if (m.portWatchpoints.size || m.portLogPorts.size) m.recordPortWatch(port, value, 'out');
  };
}
