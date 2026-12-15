/**
 * TRS-80 bus wiring: the CPU's memory hooks and its I/O ports. The Model I
 * has one port; the Model III's are listed in model3-board.ts.
 *
 * Everything but the cassette port is memory-mapped (memory.ts). Port 0xFF
 * (Technical Reference Handbook; bit meanings confirmed against MAME's and
 * xtrs's port handlers):
 *
 *   OUT  bits 1-0  cassette output level (00 and 11 = rest, 01 = +, 10 = -)
 *        bit 2     cassette motor relay (1 = on)
 *        bit 3     MODESEL: 1 = 32 characters a line
 *   IN   bit 7     cassette input flip-flop (set by a tape pulse, cleared by
 *                  any OUT to the port)
 *        bit 6     MODESEL, inverted
 *        bits 5-0  read 1
 *
 * No other port is decoded; they read open bus (0xFF). There is no memory
 * contention to apply: a CPU access to video RAM during the picture wins
 * outright and blanks the cell under the beam instead (video.ts's
 * Trs80VideoHash, noted here at High accuracy).
 */

import type { Trs80Machine } from './trs80-machine.ts';

/** Install the CPU memory read/write hooks. */
export function installTrs80MemoryHooks(m: Trs80Machine): void {
  const memory = m.memory;
  const cpu = m.cpu;

  cpu.read8 = (addr: number): number => {
    addr &= 0xFFFF;
    const val = memory.readByte(addr);
    if (addr >= 0x3800 && addr < 0x3C00) m.activity.keyboardReads++;
    else if (addr >= 0x3C00 && addr < 0x4000) { if (m.hashOn) m.noteVideoAccess(); }
    else if (addr >= 0x37EC && addr < 0x37F0 && m.expansion.fitted) m.activity.fdcAccesses++;
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val, 'read');
    return val;
  };

  cpu.write8 = (addr: number, val: number): void => {
    addr &= 0xFFFF;
    memory.writeByte(addr, val);
    if (addr >= 0x3C00 && addr < 0x4000) { if (m.hashOn) m.noteVideoAccess(); }
    else if (addr >= 0x37EC && addr < 0x37F0 && m.expansion.fitted) m.activity.fdcAccesses++;
    if (m.memWatchpoints.length > 0 && m.memWatchHit === null) m.recordMemWatch(addr, val & 0xFF, 'write');
  };

  cpu._contendAccurate = () => {};
  cpu.contend = () => {};
}

/** Wire CPU port I/O: port 0xFF on the Model I, E0-FF on the Model III. */
export function wireTrs80PortIO(m: Trs80Machine): void {
  if (m.variant.model3) { wireModel3PortIO(m); return; }
  const cassette = m.cassette;

  m.cpu.portOutHandler = (port: number, val: number): void => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, val & 0xFF, 'out');
    if ((port & 0xFF) !== 0xFF) return;
    const before = cassette.audioLevel;
    cassette.write(val, m.cpu.tStates);
    if (cassette.audioLevel !== before) m.activity.soundToggled = true;
  };

  m.cpu.portInHandler = (port: number): number => {
    let val = 0xFF;
    if ((port & 0xFF) === 0xFF) {
      val = cassette.read(m.cpu.tStates);
      if (cassette.running) m.activity.tapeReads++;
    }
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, val, 'in');
    return val;
  };
}

/** The Model III's ports: the board's E0-F8 and the cassette's FF. Port
 *  decode is 8-bit, as on the Model I. */
function wireModel3PortIO(m: Trs80Machine): void {
  const cassette = m.cassette;
  const board = m.board;

  m.cpu.portOutHandler = (port: number, val: number): void => {
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, val & 0xFF, 'out');
    const p = port & 0xFF;
    if (p === 0xFF) {
      const before = cassette.audioLevel;
      cassette.write(val, m.cpu.tStates);
      if (cassette.audioLevel !== before) m.activity.soundToggled = true;
      return;
    }
    if (!board.write(p, val)) return;
    if (p >= 0xEC && p <= 0xEF) cassette.setMotor(board.cassetteMotor, m.cpu.tStates);
    else if (p >= 0xF0 && p <= 0xF7 && board.disksFitted) m.activity.fdcAccesses++;
  };

  m.cpu.portInHandler = (port: number): number => {
    const p = port & 0xFF;
    let val = 0xFF;
    if (p === 0xFF) {
      val = cassette.read(m.cpu.tStates);
      board.clearCassetteInts();
      if (cassette.running) m.activity.tapeReads++;
    } else {
      val = board.read(p) ?? 0xFF;
      if (p >= 0xF0 && p <= 0xF3 && board.disksFitted) m.activity.fdcAccesses++;
    }
    if (m.portWatchpoints.size > 0) m.recordPortWatch(port & 0xFFFF, val, 'in');
    return val;
  };
}
