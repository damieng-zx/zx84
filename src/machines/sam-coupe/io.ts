import type { SamCoupeMachine } from './sam-coupe.ts';
import { FRAME, samColour } from './asic.ts';

// SPEN inactive. D7 sense remains provisional. The cassette supplies D6.
const IDLE_PINS = 0;

// From the post-WAIT Z80 callback to the transfer seen by the board.
export const MEMORY_WRITE_T = 3;
export const PORT_WRITE_T = 4;

export function readPort(m: SamCoupeMachine, port: number, t: number): number {
  if ((port & 0xe8) === 0xe0) return m.diskPort(port, t)?.read(port & 3, (port >> 2) & 1) ?? 0xff;
  const time = t % FRAME;
  const { asic, memory, keyboard } = m;
  const high = (port >> 8) & 255;
  switch (port & 255) {
    case 0xf8: return asic.readPen(!!(high & 1), time);
    case 0xf9:
      m.keyboardRead = true;
      return asic.status(time) | (keyboard.scan(high) & 0xe0);
    case 0xfa: return memory.lmpr;
    case 0xfb: return memory.hmpr;
    case 0xfc: return asic.vmpr | 0x80;
    case 0xfe: {
      m.keyboardRead = true;
      const now = m.busTime(t);
      let keys = keyboard.scan(high) & 31;
      // The mouse can pull D0–D3 low alongside Control and the arrows.
      // D4 stays with Right and EAR is sampled on every FE read.
      if (high === 255 && m.mouse.connected) keys &= 16 | m.mouse.read(now);
      return IDLE_PINS | m.cassette.read(now) | keys;
    }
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
      asic.setVideo(value & 127, asic.border, t);
      break;
    case 0xfe:
      if ((asic.border ^ value) & 0x10) {
        m.advanceSound(t);
        m.speakerChanged = true;
      }
      if ((asic.border ^ value) & 8) m.cassette.recorder.observe((value >> 3) & 1, m.busTime(t));
      asic.setVideo(asic.vmpr, value, t);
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
        asic.beforeScreenWrite(page, addr, m.frameTime + MEMORY_WRITE_T);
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
    writePort(m, port, value, m.frameTime + PORT_WRITE_T);
    if (m.portWatchpoints.size || m.portLogPorts.size) m.recordPortWatch(port, value, 'out');
  };
}
