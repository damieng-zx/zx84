/**
 * Port I/O dispatch and memory hooks.
 *
 * Wires the Z80 CPU's port-in/port-out handlers and memory read/write hooks
 * to the appropriate Spectrum subsystems (ULA, AY, memory banking, FDC,
 * Kempston joystick, contention, and floating bus).
 */

import type { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { USPEECH_TOGGLE_ADDR } from '@/machines/spectrum/peripherals/currah-uspeech.ts';
import { ULAPLUS_DATA_PORT, ULAPLUS_REGISTER_PORT } from '@/machines/spectrum/ulaplus.ts';

/** Latch `val` into the 128K paging register at port 0x7FFD. */
function page7FFD(s: Spectrum, val: number): void {
  // Screen flip (bit 3): render up to the beam with the old screen first.
  if (((val ^ s.memory.port7FFD) & 0x08) !== 0 && !s.memory.pagingLocked) s.flushBeam();
  s.memory.bankSwitch(val, s.hasSlot0Overlay);
}

/**
 * Override Z80 read8/write8 to apply per-access ULA contention and
 * silently discard writes to ROM (0x0000-0x3FFF).
 */
export function installMemoryHooks(s: Spectrum): void {
  const memory = s.memory;
  const contention = s.contention;
  const v = s.variant;
  const cpu = s.cpu;
  // Capture stable references once so the hot path is a single array
  // index rather than property-chain dereferencing every read. `flat` is
  // the live 64KB view (its identity never changes — only its contents
  // do, mutated by bankSwitch). slotContended and slotAlias are also stable.
  const flat = memory.flat;
  const slotContended = contention.slotContended;
  const slotAlias = memory.slotAlias;
  // The +2A/+3 floating bus also holds bytes the CPU moves (see holdCpuByte).
  const busHoldsCpuByte = v.hasGateArrayFloatingBus;

  cpu.read8 = (addr: number): number => {
    addr &= 0xFFFF;
    if (cpu.accurateTiming && slotContended[addr >>> 14] !== 0) {
      cpu.tStates += contention.contentionDelay(cpu.tStates);
      if (busHoldsCpuByte) contention.holdCpuByte(cpu.tStates, flat[addr]);
    }
    const val = flat[addr];
    if (s.memWatchpoints.length > 0 && s.memWatchHit === null) s.recordMemWatch(addr, val, 'read');
    return val;
  };

  // Internal bus contention (no MREQ). Paging updates slotContended in
  // place and cannot change during a group of cycles at the same address.
  cpu.canSkipContention = addr => slotContended[addr >>> 14] === 0;

  // Build the cycle-exact impl once and stash on cpu so turbo can swap
  // `cpu.contend` between this and a true no-op (see frameLoop turbo enter/exit).
  // No accurateTiming check inside — the swap means we never call the accurate
  // impl when turbo is on, and Firefox can then inline the no-op away at every
  // bare `this.contend(addr)` site across exec-main/ed/index/cb.
  cpu._contendAccurate = v.hasIOContention ? (addr: number): void => {
    if (slotContended[addr >>> 14] !== 0) {
      cpu.tStates += contention.contentionDelay(cpu.tStates);
    }
  } : () => {};
  cpu.contend = cpu._contendAccurate;

  // Bytes of the displayed bank that affect rendering (bitmap + attributes),
  // as an offset within the bank. Every model needs the attributes too: a
  // multicolour engine rewrites a cell's attribute right after the ULA has
  // fetched it, and without the flush the lazy renderer would draw the line
  // just fetched with the next line's colours.
  // The Pentagon 1024's hardware multicolour reads attributes from 0x2000-
  // 0x37FF of the bank too, so it widens the window (setVramFlushLen).
  let vramFlushLen = 0x1B00;
  s.setVramFlushLen = (len: number): void => { vramFlushLen = len; };
  const slotIsScreen = memory.slotIsScreen;

  cpu.write8 = (addr: number, val: number): void => {
    addr &= 0xFFFF;
    if (cpu.accurateTiming && slotContended[addr >>> 14] !== 0) {
      cpu.tStates += contention.contentionDelay(cpu.tStates);
      if (busHoldsCpuByte) contention.holdCpuByte(cpu.tStates, val & 0xFF);
    }
    if (addr < 0x4000) {
      if (s.multiface.pagedIn) {
        if (addr < 0x2000) return; // MF ROM — discard
        // 0x2000-0x3FFF: MF RAM — allow through
      } else if (s.mgtPlusD.pagedIn) {
        if (addr < 0x2000) return; // +D shadow ROM — discard
        // 0x2000-0x3FFF: +D RAM — allow through
      } else if (s.interface1.pagedIn) {
        return; // IF1 ROM (0x0000-0x1FFF) + Spectrum ROM upper half — all ROM
      } else if (s.betaDisk.pagedIn) {
        return; // TR-DOS ROM (0x0000-0x3FFF) — all ROM, discard writes
      } else if (s.currah.pagedIn) {
        return; // µSpeech ROM and registers (installCurrahHooks) — nothing to store
      } else if (s.interface2.inserted) {
        return; // IF2 cartridge ROM (0x0000-0x3FFF) — all ROM, no /WR line at the cart slot
      } else if (s.vtx5000.enabled && s.vtx5000.vtxRomPaged && addr >= 0x2000) {
        // VTX-5000: 0x2000-0x3FFF is RAM — allow through
      } else if (!memory.specialPaging && !memory.ramAtZero) {
        return; // Normal ROM — discard
      }
    }
    // 16K Spectrum: upper 32KB is unpopulated. Drop writes so the shared
    // open-bus buffer stays all-0xFF for reads.
    if (memory.is16K && addr >= 0x8000) return;
    // Flush before any write into the displayed bank — through 0x4000, or
    // through 0xC000 when bank 7 (shadow screen, shown) or bank 5 is paged
    // there — so already-fetched beam positions keep the old data.
    if (slotIsScreen[addr >>> 14] !== 0 && (addr & 0x3FFF) < vramFlushLen) {
      s.flushBeam();
    }
    if (addr >= 0x5800 && addr < 0x5B00) s.activity.attrWrites++;
    const v = val & 0xFF;
    flat[addr] = v;
    // Bank aliasing write-through: when two slots map the same RAM bank
    // (e.g. currentBank=5 maps bank 5 to slot 1 and slot 3), real hardware
    // sees both windows as the same physical chip — writes through one
    // must appear at the other. slotAlias[slot] is the mirror slot index,
    // or -1 in the common case (no aliasing — branch predicts cheaply).
    const alias = slotAlias[addr >>> 14];
    if (alias >= 0) flat[(alias << 14) | (addr & 0x3FFF)] = v;
    if (s.memWatchpoints.length > 0 && s.memWatchHit === null) s.recordMemWatch(addr, val & 0xFF, 'write');
  };

  // A Timex's memory is swapped in 8K chunks (see timex-mmu.ts): whether a
  // write lands depends on the chunk, not on whether the address is below 0x4000.
  // Its own write path keeps that test off every other machine's.
  const mmu = memory.timexMmu;
  if (mmu !== null) {
    const writable = mmu.writable;
    cpu.write8 = (addr: number, val: number): void => {
      addr &= 0xFFFF;
      if (cpu.accurateTiming && slotContended[addr >>> 14] !== 0) {
        cpu.tStates += contention.contentionDelay(cpu.tStates);
      }
      if (writable[addr >>> 13] === 0) return;   // ROM, or a dock chunk with nothing to write to
      if (slotIsScreen[addr >>> 14] !== 0 && (addr & 0x3FFF) < vramFlushLen) s.flushBeam();
      if (addr >= 0x5800 && addr < 0x5B00) s.activity.attrWrites++;
      flat[addr] = val & 0xFF;
      if (s.memWatchpoints.length > 0 && s.memWatchHit === null) s.recordMemWatch(addr, val & 0xFF, 'write');
    };
  }

  // The 128K and +2 decode port 0x7FFD without looking at RD or WR, so a read
  // latches whatever is on the data bus as if it had been written: the ULA's
  // floating byte, or whatever the port returned. (The +2A/+3 gate array and the
  // clones tell the two apart.)
  const readPages = v.hasBanking && v.hasFloatingBus;

  cpu.portIn = (port: number): number => {
    // The core invokes portIn 3T into the IORQ cycle (the late sample point);
    // contention probes must anchor at the cycle START, hence offset 3.
    if (cpu.accurateTiming) contention.applyIOContention(port, cpu, 3);
    // RZX playback: the read returns what the recording says, and the hardware
    // behind the port is not touched (keyboard, tape, disk and joystick input
    // all come from the recording; the timing above is still the machine's).
    const rzx = s.rzx;
    const val = rzx !== null ? rzx.nextIn() : cpu.portInHandler ? cpu.portInHandler(port) : 0xFF;
    if (readPages && v.decodes7FFD(port)) page7FFD(s, val & 0xFF);
    if (s.tracing && s.traceMode !== 'full') s.logPortAccess('IN', port, val);
    return val;
  };

  cpu.portOut = (port: number, val: number): void => {
    if (cpu.accurateTiming) contention.applyIOContention(port, cpu);
    if (s.tracing && s.traceMode !== 'full') s.logPortAccess('OUT', port, val);
    if (cpu.portOutHandler) cpu.portOutHandler(port, val);
  };

  installCurrahHooks(s);
}

/**
 * The Currah µSpeech watches the address bus and ignores whether a cycle is for
 * memory or a port, so with one fitted every CPU access also goes past it. The
 * hooks are swapped in and out with the unit: a Spectrum without one pays nothing.
 */
function installCurrahHooks(s: Spectrum): void {
  const { cpu, currah, memory } = s;
  const { read8, write8, portIn, portOut } = cpu;

  const fitted = {
    read8: (addr: number): number => {
      const val = read8(addr);
      if ((addr & 0xFFFF) === USPEECH_TOGGLE_ADDR) currah.toggle(memory, s.hasSlot0Overlay);
      return val;
    },
    write8: (addr: number, val: number): void => {
      write8(addr, val);
      if ((addr & 0xFFFF) < 0x4000) currah.busWrite(addr & 0xFFFF, val, memory, s.hasSlot0Overlay);
    },
    portIn: (port: number): number => {
      let val = portIn(port);
      // An even port is the ULA's as well: both drive the bus, and lows win.
      // (An RZX recording already holds what the real bus gave.)
      if (currah.pagedIn && (port & 0xF000) === 0x1000 && s.rzx === null) val &= memory.flat[0x1000];
      if ((port & 0xFFFF) === USPEECH_TOGGLE_ADDR) currah.toggle(memory, s.hasSlot0Overlay);
      return val;
    },
    portOut: (port: number, val: number): void => {
      portOut(port, val);
      if ((port & 0xFFFF) < 0x4000) currah.busWrite(port & 0xFFFF, val, memory, s.hasSlot0Overlay);
    },
  };

  const plain = { read8, write8, portIn, portOut };
  currah.onFitted = (on) => { Object.assign(cpu, on ? fitted : plain); };
  currah.onFitted(currah.enabled);
}

export function wirePortIO(s: Spectrum): void {
  const v = s.variant;
  const plus = s.ulaplus;

  /** ULAplus (when fitted): an OUT to its register or data port, decoded on all
   *  16 address bits. Both have A0, A1 and A5 set, so nothing else on the board
   *  decodes them. True if it was one of them. A data write that changes the
   *  colours on screen renders up to the beam in the old ones first. */
  function writeUlaPlus(port: number, val: number): boolean {
    const p = port & 0xFFFF;
    if (p === ULAPLUS_REGISTER_PORT) {
      plus.selectRegister(val);
      return true;
    }
    if (p === ULAPLUS_DATA_PORT) {
      if (plus.changesPicture(val)) s.flushBeam();
      plus.writeData(val);
      s.syncUlaPlus();
      return true;
    }
    return false;
  }

  /** A write to the ULA port (0xFE): the beeper, MIC, the border colour. */
  function writeUla(val: number): void {
    const newBeeperBit = (val >> 4) & 1;
    if (newBeeperBit !== s.mixer.prevBeeperBit) {
      s.activity.beeperToggled = true;
      s.mixer.prevBeeperBit = newBeeperBit;
    }
    s.flushBeam();
    s.ula.writePort(val);
    s.micRecorder.observe((val >> 3) & 1, s.cpu.tStates);
  }

  /** A read of the ULA port (0xFE): the keyboard half-rows and the EAR bit, with
   *  the tape deck and loader detection kept in step. */
  function readUla(port: number): number {
    s.activity.ulaReads++;
    s.advanceTapeTo();
    if (s.ula.tapeActive) {
      // tapePolls counts every ULA read while the tape plays (any port);
      // earReads is the 0xFF subset (standard ROM loader). Custom loaders
      // poll non-0xFF ports, so tapePolls is what engages turbo for them.
      s.activity.tapePolls++;
      if ((port >> 8) === 0xFF) s.activity.earReads++;
    }
    // A gun in the tape socket is polled for its trigger and its light in tight
    // counted loops that look just like a tape loader's, so the deck does not
    // listen while a shot is taken. A tape that is playing has the socket instead.
    const { wiring } = s.lightSensor;
    const gunInEar = wiring === 'ear' && !s.ula.tapeActive;
    const shooting = (gunInEar || wiring === 'gunstick-sinclair') && !s.ula.tapeActive && s.lightSensor.shooting;
    if (s.tape.loaded && !s.tape.finished && !shooting) {
      const playing = s.tape.playing && !s.tape.paused;
      // Auto play/stop: sniff the IN A,(0xFE) cadence to start/stop the tape.
      const event = s.loaderDetector.onULARead(s.cpu, playing);
      if (event === 'start') {
        s.tape.paused = false;
        if (!s.tape.playing) s.tape.startPlayback();
        // Nothing advanced the deck while it was paused, and
        // tapeLastAdvanceT still reads the top of this frame — measure the
        // next advance from now, or the deck gets up to a frame of
        // catch-up (tens of pilot edges) the moment the loader resumes.
        s.resetTapeAdvance();
        s.activity.loaderDetected = true;
      } else if (event === 'stop') {
        s.tape.paused = true;
      }
    }
    const val = s.ula.readPort((port >> 8) & 0xFF);
    if (s.ula.tapeActive) {
      if (s.edgeLoader.watching) s.edgeLoader.noteRead(port, (val >> 6) & 1);
      return val;
    }
    if (wiring === 'pen-ear') {
      const light = s.sensorSeesLight();
      if (light) s.activity.mouseReads++;
      return (val & 0xBF) | (s.lightSensor.earLevel(light) << 6);
    }
    if (wiring === 'gunstick-sinclair' && (port & 0x1000) === 0) {
      const bits = s.lightSensor.sinclairBits(s.sensorSeesLight());
      if (bits !== 0) s.activity.mouseReads++;
      return val & ~bits;
    }
    if (!gunInEar) return val;
    if (shooting) s.activity.mouseReads++;
    return (val & 0xBF) | (s.lightSensor.earLevel(s.lightSensor.triggerPulled && s.sensorSeesLight()) << 6);
  }

  /** A read of the AY register last selected. Register 14 is the I/O port the
   *  Spectrum wires to the AUX / KEYPAD socket. As an input (R7 bit 6 clear) it
   *  reads the socket's lines, which idle high. As an output, which is how the
   *  128K ROM leaves it (R7 = 0xFF), a bit written high can still be held low by
   *  what is plugged in: the light gun games write a 1 to the bit they are about
   *  to read, and do not turn the port round first. */
  function readAy(): number {
    if (s.ay.selectedReg !== 14) return s.ay.readRegister(s.ay.selectedReg);
    let pins = 0xFF;
    if (s.lightSensor.wiring === 'aux') {
      s.activity.mouseReads++;
      pins = s.lightSensor.auxPins(s.sensorSeesLight());
    }
    return (s.ay.regs[7] & 0x40) === 0 ? pins : s.ay.readRegister(14) & pins;
  }

  const mmu = s.memory.timexMmu;
  /** The 2068's own parts: the AY, its joystick ports, and no Kempston. */
  const is2068 = mmu !== null && mmu.hasExrom;

  /** Timex SCLD: only its own ports answer, each decoded on the low eight address
   *  bits - 0xFE (the ULA), 0xFF (screen mode, hi-res colour, interrupt disable,
   *  dock / EXROM select), 0xF4 (which 8K chunks come from the dock or EXROM) and the
   *  SpecDrum's 0xDF. A 2068 adds the AY at 0xF5 / 0xF6.
   *  Nothing else on the board listens to an OUT. */
  function timexOut(port: number, val: number): void {
    const low = port & 0xFF;
    if (low === 0xFE) {
      writeUla(val);
    } else if (plus.fitted && writeUlaPlus(port, val)) {
      // ULAplus on a TC2048: its ports are fully decoded, so they are tested
      // before the SCLD's low-byte-only ones below could claim them.
    } else if (low === 0xFF) {
      const timex = s.timex!;
      // The mode, the hi-res colour and the border it implies change what the
      // beam draws from here on: render up to it in the old state first.
      if (((timex.dec ^ val) & 0x3F) !== 0) s.flushBeam();
      timex.write(val);
      s.ula.setTimexVideo(val);
      if (mmu !== null) mmu.select(mmu.f4, timex.exRom);
    } else if (mmu !== null && low === 0xF4) {
      mmu.select(val, s.timex!.exRom);
    } else if (is2068 && low === 0xF5) {
      s.ay.selectRegister(val);
    } else if (is2068 && low === 0xF6) {
      s.ay.writeRegister(s.ay.selectedReg, val);
      s.activity.ayWrites++;
    } else if (s.specdrum.enabled && s.specdrum.matchPort(port)) {
      s.specdrum.writePort(val);
      s.activity.specdrumWrites++;
    }
  }

  /** Timex SCLD reads: 0xFE is the ULA with bits 5 and 7 always clear, 0xFF and 0xF4
   *  return the last byte written to them, the Kempston joystick answers any port with
   *  A5 low, and there is no floating bus - an unattached port is 0xFF. A 2068 has no
   *  Kempston port: its joysticks and the AY answer at 0xF6. */
  function timexIn(port: number): number {
    const low = port & 0xFF;
    if (low === 0xFE) return readUla(port) & 0x5F;
    if (plus.fitted && (port & 0xFFFF) === ULAPLUS_DATA_PORT) return plus.readData();
    if (low === 0xFF) return s.timex!.dec;
    if (mmu !== null && low === 0xF4) return mmu.f4;
    if (is2068) return low === 0xF6 ? readAyData(port) : 0xFF;
    if ((port & 0x20) === 0) {
      s.activity.kempstonReads++;
      return s.joystick.state;
    }
    return 0xFF;
  }

  /** IN 0xF6: the AY register last selected. Register 14 is the AY spare I/O port,
   *  which the 2068 wires to its two joystick ports: with the port set to input
   *  (register 7 bit 6 clear) address lines A8 and A9 pick the left and right stick,
   *  and a stick reads 0 on each direction or fire it holds. */
  function readAyData(port: number): number {
    if (s.ay.selectedReg === 14 && (s.ay.regs[7] & 0x40) === 0) {
      return s.timexJoystick.read((port >> 8) & 3);
    }
    return s.ay.readRegister(s.ay.selectedReg);
  }

  s.cpu.portOutHandler = (port: number, val: number) => {
    if (s.portWatchpoints.size > 0) s.recordPortWatch(port & 0xFFFF, val, 'out');

    if (s.timex !== null) { timexOut(port, val); return; }

    if (plus.fitted && writeUlaPlus(port, val)) return;

    // MGT +D ports (page out, WD1772 registers, control register). Handled
    // first and returned so a +D OUT can't also trip banking/AY decoding.
    if (s.mgtPlusD.enabled && s.mgtPlusD.matchPort(port)) {
      s.mgtPlusD.writePort(port, val, s.memory);
      return;
    }

    // ZX Interface 1 microdrive/control ports (0xE7/0xEF/0xF7). Handled and
    // returned like the +D — shares 0xE7/0xEF with it but never both enabled.
    if (s.interface1.enabled && s.interface1.matchPort(port)) {
      s.interface1.writePort(port, val);
      return;
    }

    // Beta Disk (TR-DOS) ports (0x1F/0x3F/0x5F/0x7F/0xFF, active only while the
    // TR-DOS ROM is paged in). Handled first and returned so a Beta OUT can't
    // also trip ULA / banking / AY decoding.
    if (s.betaDisk.enabled && s.betaDisk.matchPort(port)) {
      s.betaDisk.writePort(port, val);
      return;
    }

    // SpecDrum DAC: low byte 0xDF, high byte ignored. Write-only, so it needs no
    // IN-side counterpart. 0xDF has A0=1 and A1=1, so it can't also be a ULA
    // write or an AY/7FFD decode — return like the other interface ports.
    if (s.specdrum.enabled && s.specdrum.matchPort(port)) {
      s.specdrum.writePort(val);
      s.activity.specdrumWrites++;
      return;
    }

    // Multiface 128 "invisible" latch: OUT 0x3F hides the interface until the
    // button is pressed again (its ROM's exit does OUT 0x3F or OUT 0xBF per its
    // hide option, then pages itself out with IN 0x3F). OUT 0xBF leaves it live.
    if (s.multiface.enabled && s.multiface.variant === 'MF128' && (port & 0xFF) === 0x3F) {
      s.multiface.armed = false;
    }

    // ULA port: any port with bit 0 = 0
    if ((port & 0x01) === 0) writeUla(val);

    // 128K bank switching: port 0x7FFD
    if (v.hasBanking) {
      if (v.decodes7FFD(port)) {
        page7FFD(s, val);
      }

      // Pentagon 1024: port 0xEFF7 (128K / 1MB mode gate, ROM-as-RAM, turbo, video).
      // Bit 5 (hardware multicolour) changes how the display is drawn, so
      // render up to the beam in the old mode first.
      if (v.decodesEFF7(port)) {
        if (((val ^ s.memory.portEFF7) & 0x20) !== 0) s.flushBeam();
        s.memory.writeEFF7(val, s.hasSlot0Overlay);
        s.syncPentagonVideo();
      }

      // +2A: port 0x1FFD. Once paging is locked (7FFD bit 5), hardware
      // freezes the whole register — the motor bit lives in the same port,
      // so it must be ignored too, not just the paging-related bits that
      // bankSwitch1FFD already gates on pagingLocked internally.
      if (v.decodes1FFD(port)) {
        const wasLocked = s.memory.pagingLocked;
        s.memory.bankSwitch1FFD(val, s.hasSlot0Overlay);
        if (v.hasFDC && !wasLocked) s.fdc.setMotor((val & 0x08) !== 0, s.cpu.tStates);
      }

      // FDC data write: port 0x3FFD
      if (v.decodesFDCData(port)) {
        s.fdc.writeData(val, s.cpu.tStates);
        s.activity.fdcAccesses++;
      }
    }

    // VTX-5000 8251 USART ports (active when VTX-5000 enabled)
    if (s.vtx5000.enabled) {
      const lo = port & 0xFF;
      if (lo === 0xFF) { s.vtx5000.writeControl(val); return; }
      if (lo === 0x7F) { s.vtx5000.writeData(val); return; }
    }

    // SAA1099 card: the chip at 0x00FF / 0x01FF, and its on/off switch among the
    // codes sent to the AY's register port, which the AY below also sees.
    if (s.saaCard.fitted) {
      if (s.saaCard.matchPort(port)) {
        s.saaCard.writePort(port, val);
        s.activity.saaWrites++;
        return;
      }
      if (s.saaCard.matchControlPort(port)) s.saaCard.writeControl(val);
    }

    // AMX mouse PIO control ports (active when AMX enabled, A7=0)
    if (s.amxMouse.enabled && (port & 0x80) === 0) {
      const lo = port & 0xE0;
      if (lo === 0x40) { s.amxMouse.pioControlWrite('A', val); }
      if (lo === 0x60) { s.amxMouse.pioControlWrite('B', val); }
    }

    // AY ports — 128K only
    if (v.hasAY) {
      if ((port & 0xC002) === 0xC000) {
        s.ay.selectRegister(val);
      }
      if ((port & 0xC002) === 0x8000) {
        s.ay.writeRegister(s.ay.selectedReg, val);
        s.activity.ayWrites++;
      }
    }
  };

  s.cpu.portInHandler = (port: number): number => {
    const val = dispatch(port);
    if (s.portWatchpoints.size > 0) s.recordPortWatch(port & 0xFFFF, val, 'in');
    return val;
  };

  function dispatch(port: number): number {
    if (s.timex !== null) return timexIn(port);

    // ULAplus data port (the register port is write-only, so a read of it falls
    // through to whatever else answers there: the floating bus on most boards).
    if (plus.fitted && (port & 0xFFFF) === ULAPLUS_DATA_PORT) return plus.readData();

    // MGT +D ports (page in, WD1772 registers) take priority.
    if (s.mgtPlusD.enabled && s.mgtPlusD.matchPort(port)) {
      return s.mgtPlusD.readPort(port, s.memory);
    }

    // ZX Interface 1 microdrive data / status ports.
    if (s.interface1.enabled && s.interface1.matchPort(port)) {
      return s.interface1.readPort(port);
    }

    // Beta Disk (TR-DOS) ports — active only while the TR-DOS ROM is paged in.
    if (s.betaDisk.enabled && s.betaDisk.matchPort(port)) {
      return s.betaDisk.readPort(port);
    }

    // ULA port: any port with bit 0 = 0
    if ((port & 0x01) === 0) return readUla(port);

    // AY register read: port 0xFFFD — 128K only. The +2A/+3 also answer at the
    // data port, 0xBFFD, which is where The Living Daylights reads its light gun.
    if (v.hasAY && ((port & 0xC002) === 0xC000 || (v.readsAyAtBFFD && (port & 0xC002) === 0x8000))) {
      return readAy();
    }

    // FDC ports
    if (v.hasSpecialPaging) {
      if (v.decodesFDCStatus(port)) {
        if (!v.hasFDC) return 0xFF;
        return s.fdc.readStatus(s.cpu.tStates);
      }
      if (v.decodesFDCData(port)) {
        if (!v.hasFDC) return 0xFF;
        s.activity.fdcAccesses++;
        return s.fdc.readData(s.cpu.tStates);
      }
    }

    // AMX mouse PIO data ports (A7=0) and button port (0xDF).
    // Intentional bus priority: the AMX hardware decodes only A5-A7, so its
    // X-counter port (0x00-0x1F) overlaps the Kempston joystick port 0x1F —
    // on real hardware both interfaces would fight to drive the bus. When
    // the AMX mouse is enabled it sits EARLIER in this chain and wins 0x1F
    // (and 0xDF over the Kempston mouse), mirroring the FAQ's "joystick
    // takes priority over the keyboard" rule for overlapping decodes.
    if (s.amxMouse.enabled) {
      if ((port & 0x80) === 0) {
        const lo = port & 0xE0;
        if (lo === 0x00) { s.activity.mouseReads++; return s.amxMouse.dirX & 1; }
        if (lo === 0x20) { s.activity.mouseReads++; return s.amxMouse.dirY & 1; }
      }
      if ((port & 0xFF) === 0xDF) {
        s.activity.mouseReads++;
        return s.amxMouse.buttons;
      }
    }

    // Kempston mouse: port low byte = 0xDF
    if (s.kempstonMouse.enabled && (port & 0xFF) === 0xDF) {
      const hi = (port >> 8) & 0xFF;
      if (hi === 0xFB) { s.activity.mouseReads++; return s.kempstonMouse.x & 0xFF; }
      if (hi === 0xFF) { s.activity.mouseReads++; return s.kempstonMouse.y & 0xFF; }
      if (hi === 0xFA) { s.activity.mouseReads++; return s.kempstonMouse.buttons; }
    }

    // MF3 port latches — only live once the button's NMI has armed the interface.
    if (s.multiface.enabled && s.multiface.variant === 'MF3' && s.multiface.armed
        && (port & 0xFF) === 0x3F) {
      const hi = (port >> 8) & 0xFF;
      if (hi === 0x7F) return s.memory.port7FFD;
      if (hi === 0x1F) return s.memory.port1FFD;
    }

    // Multiface port handling (IN-triggered paging). MF1's narrower decode is
    // always live; MF128/MF3 page IN only while armed (the button arms them, the
    // MF128's OUT 0x3F hides them). Paging OUT always works, so a ROM that has
    // just hidden itself can still leave.
    if (s.multiface.enabled && s.multiface.romLoaded) {
      const mfPort = s.multiface.matchPort(port);
      if (mfPort === 'in' && !s.multiface.pagedIn
          && (s.multiface.variant === 'MF1' || s.multiface.armed)) {
        s.multiface.pageIn(s.memory, s.memory.slot0Bank);
        return 0xFF;
      }
      if (mfPort === 'out' && s.multiface.pagedIn) {
        s.multiface.pageOut(s.memory);
        if (s.multiface.variant === 'MF1') return s.joystick.state;
        return 0xFF;
      }
    }

    // VTX-5000 8251 USART ports
    if (s.vtx5000.enabled) {
      const lo = port & 0xFF;
      if (lo === 0xFF) return s.vtx5000.readStatus();
      if (lo === 0x7F) return s.vtx5000.readData();
    }

    // A light gun on a joystick interface, in place of the Kempston joystick.
    // Shooting Range reads the Gunstick at 0xDF, where an interface that decodes A5
    // alone answers as well.
    if ((s.lightSensor.wiring === 'kempston' && (port & 0x00E0) === 0)
        || (s.lightSensor.wiring === 'gunstick-kempston' && (port & 0x0020) === 0)) {
      s.activity.mouseReads++;
      return s.lightSensor.kempstonByte(s.sensorSeesLight());
    }

    // Kempston joystick: bits 5-7 of low byte all zero (only when fitted).
    // The Gunstick games look for one first and, if anything answers, take the gun to be
    // on it: so there is none while the gun is on a Sinclair port.
    if (s.joystick.enabled && s.lightSensor.wiring !== 'gunstick-sinclair' && (port & 0x00E0) === 0) {
      s.activity.kempstonReads++;
      return s.joystick.state;
    }

    // The dk'tronics light pen's box decodes A6 low alone: its software reads 0x3F,
    // or 0x95 in one version.
    if (s.lightSensor.wiring === 'pen-port' && (port & 0x40) === 0) {
      s.activity.mouseReads++;
      return s.lightSensor.penByte(s.sensorSeesLight());
    }

    // Scorpion: IN from 7FFD / 1FFD switches the Turbo+ clock, and the #FF
    // port reads the attribute being displayed (see scorpion.ts).
    if (s.scorpion !== null) return s.scorpion.readPort(port);

    // Unattached port — Ferranti ULA models float the bus to whatever the
    // ULA is fetching.
    if (v.hasFloatingBus) {
      return s.contention.floatingBusRead(s.cpu.tStates, s.memory.screenBank);
    }
    // Amstrad gate array (+2A/+3): only ports of the form 0000 xxxx xxxx xx01
    // see the last byte moved through contended memory, and only while 7FFD paging is
    // unlocked; everything else is pulled up to 0xFF. (Arkanoid's IN 0xFF is
    // outside that decode, hence its hang on a real +3.)
    if (v.hasGateArrayFloatingBus && (port & 0xF003) === 0x0001 && !s.memory.pagingLocked) {
      return s.contention.floatingBusRead(s.cpu.tStates, s.memory.screenBank, true);
    }
    return 0xFF;
  }
}
