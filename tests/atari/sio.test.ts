/**
 * Native SIO tests: the DCB handshake, sector transfers, error statuses, and
 * the machine trap that services the OS's SIO entry without the bit-level
 * serial routine.
 *
 * Status codes are the OS's: 1 done, 138 timeout (no device answered),
 * 139 NAK (command refused), 144 device error (the drive answered but
 * failed). The bus ID is DDEVIC + DUNIT - 1, as the OS's SIO forms it.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AtariMachine } from '@/machines/atari/atari-machine.ts';
import { ATR_HEADER_SIZE, ATR_MAGIC } from '@/media/floppy/atr.ts';
import { ATARI_OS_SIZE, ATARI_XL_OS_SIZE, type AtariModel } from '@/machines/atari/models.ts';
import { parseAtariCas, sioChecksum, writeAtariCas } from '@/media/tape/atari-cas.ts';

function makeAtr(): Uint8Array {
  const sectors = 720;
  const atr = new Uint8Array(ATR_HEADER_SIZE + sectors * 128);
  atr[0] = ATR_MAGIC & 0xff;
  atr[1] = ATR_MAGIC >> 8;
  const paragraphs = (sectors * 128) >> 4;
  atr[2] = paragraphs & 0xff;
  atr[3] = (paragraphs >> 8) & 0xff;
  atr[4] = 128;
  for (let n = 1; n <= sectors; n++) {
    atr.fill(n & 0xff, ATR_HEADER_SIZE + (n - 1) * 128, ATR_HEADER_SIZE + n * 128);
  }
  return atr;
}

function makeMachine(): AtariMachine {
  const m = new AtariMachine('atari800', null);
  m.services.disks!.insert('a', makeAtr(), 'test.atr');
  return m;
}

interface Dcb {
  device?: number;
  unit?: number;
  command: number;
  buffer: number;
  length: number;
  sector?: number;
}

function setDcb(m: AtariMachine, dcb: Dcb): void {
  const w = (addr: number, value: number) => m.memory.writeByte(addr, value);
  w(0x0300, dcb.device ?? 0x31);
  w(0x0301, dcb.unit ?? 1);
  w(0x0302, dcb.command);
  w(0x0304, dcb.buffer & 0xff);
  w(0x0305, (dcb.buffer >> 8) & 0xff);
  w(0x0308, dcb.length & 0xff);
  w(0x0309, (dcb.length >> 8) & 0xff);
  w(0x030a, (dcb.sector ?? 0) & 0xff);
  w(0x030b, ((dcb.sector ?? 0) >> 8) & 0xff);
  w(0x0303, 0);
}

/** Fake the stack so the SIO return can be observed (PC 0x1200). */
function callSio(m: AtariMachine): void {
  m.cpu.sp = 0xfd;
  m.memory.writeByte(0x01fe, 0xff);
  m.memory.writeByte(0x01ff, 0x11);
  m.sio.handle();
}

describe('atari native SIO', () => {
  it('answers STATUS with the drive status block', () => {
    const m = makeMachine();
    try {
      setDcb(m, { command: 0x53, buffer: 0x4000, length: 4 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x01);
      expect(m.memory.readByte(0x4000)).toBe(0x00);
      expect(m.memory.readByte(0x4002)).toBe(0xe0); // timeout
      expect(m.cpu.pc).toBe(0x1200);
    } finally {
      m.destroy();
    }
  });

  it('reads a sector into the DCB buffer and reports the length', () => {
    const m = makeMachine();
    try {
      setDcb(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 19 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x01);
      // The OS returns the status in Y and STATUS ($30), N clear on success.
      expect(m.cpu.y).toBe(0x01);
      expect(m.memory.readByte(0x0030)).toBe(0x01);
      expect(m.cpu.p & 0x80).toBe(0);
      expect(m.cpu.p & 0x02).toBe(0);
      expect(m.memory.readByte(0x4000)).toBe(19);
      expect(m.memory.readByte(0x407f)).toBe(19);
      expect(m.memory.readByte(0x0308)).toBe(128);
    } finally {
      m.destroy();
    }
  });

  it('writes a sector from the DCB buffer', () => {
    const m = makeMachine();
    try {
      for (let i = 0; i < 128; i++) m.memory.writeByte(0x4000 + i, 0x99);
      setDcb(m, { command: 0x57, buffer: 0x4000, length: 128, sector: 6 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x01);
      expect(m.services.disks!.readSector(0x31, 6)![0]).toBe(0x99);
    } finally {
      m.destroy();
    }
  });

  it('times out on an empty drive, as if it were switched off', () => {
    // A drive that is on with no disk makes the OS print BOOT ERROR forever;
    // an empty drive is modelled as off so a diskless machine boots.
    const m = new AtariMachine('atari800', null);
    try {
      setDcb(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 1 });
      m.cpu.p &= ~0x80;
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x8a);
      expect(m.cpu.pc).toBe(0x1200); // still returns to the caller
      // An error comes back negative so the caller's BMI takes it.
      expect(m.cpu.y).toBe(0x8a);
      expect(m.cpu.p & 0x80).toBe(0x80);
    } finally {
      m.destroy();
    }
  });

  it('rejects a write to a protected disk', () => {
    const m = makeMachine();
    try {
      m.services.disks!.setWriteProtect('a', true);
      setDcb(m, { command: 0x57, buffer: 0x4000, length: 128, sector: 1 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x90); // device error 144
      expect(m.services.disks!.readSector(0x31, 1)![0]).toBe(1);
    } finally {
      m.destroy();
    }
  });

  it('addresses D2: as DDEVIC $31 with DUNIT 2', () => {
    const m = makeMachine();
    try {
      m.services.disks!.insert('b', makeAtr(), 'two.atr');
      m.services.disks!.writeSector(0x32, 5, new Uint8Array(128).fill(0x22));
      setDcb(m, { unit: 2, command: 0x52, buffer: 0x4000, length: 128, sector: 5 });
      callSio(m);
      expect(m.memory.readByte(0x4000)).toBe(0x22);
    } finally {
      m.destroy();
    }
  });

  it('times out for a device that is not there (D3:)', () => {
    const m = makeMachine();
    try {
      setDcb(m, { unit: 3, command: 0x53, buffer: 0x4000, length: 4 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x8a);
    } finally {
      m.destroy();
    }
  });

  it('rejects an unknown command', () => {
    const m = makeMachine();
    try {
      setDcb(m, { command: 0x42, buffer: 0x4000, length: 4 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x8b);
    } finally {
      m.destroy();
    }
  });
});

describe('atari native SIO: transfer length and sector numbers', () => {
  it('refuses sector 0 and a sector past the end with a NAK, before any data moves', () => {
    const m = makeMachine();
    try {
      for (const sector of [0, 721, 0xffff]) {
        for (const command of [0x52, 0x57, 0x50, 0x56]) {
          m.memory.writeByte(0x4000, 0x77);
          setDcb(m, { command, buffer: 0x4000, length: 128, sector });
          callSio(m);
          expect(m.memory.readByte(0x0303)).toBe(0x8b);
        }
      }
      expect(m.memory.readByte(0x4000)).toBe(0x77);
      // The last real sector still reads.
      setDcb(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 720 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x01);
    } finally {
      m.destroy();
    }
  });

  it('times out a read whose DBYT is longer than the sector the drive sends', () => {
    const m = makeMachine();
    try {
      setDcb(m, { command: 0x52, buffer: 0x4000, length: 256, sector: 19 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x8a);
      expect(m.memory.readByte(0x4000)).toBe(19); // what arrived is in the buffer
      expect(m.memory.readByte(0x0308)).toBe(0);  // DBYT is left as the caller set it
      expect(m.memory.readByte(0x0309)).toBe(1);
    } finally {
      m.destroy();
    }
  });

  it('reports a checksum error when DBYT is shorter than the sector the drive sends', () => {
    const m = makeMachine();
    try {
      m.memory.writeByte(0x4000 + 64, 0x55);
      setDcb(m, { command: 0x52, buffer: 0x4000, length: 64, sector: 19 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x8f);
      expect(m.memory.readByte(0x4000 + 63)).toBe(19);
      expect(m.memory.readByte(0x4000 + 64)).toBe(0x55); // nothing past DBYT was written
    } finally {
      m.destroy();
    }
  });

  it('times out a write whose DBYT is not the sector length, and writes nothing', () => {
    // A short frame leaves the drive waiting. A long one it NAKs, but the OS
    // (revision B, $E9D2-$E9D5) goes back only when no answer came at all, so
    // after the NAK it waits for a COMPLETE that is never sent. Measured on
    // revision B and XL revision 2: status $8A for a 129-byte DBYT.
    const m = makeMachine();
    try {
      for (let i = 0; i < 256; i++) m.memory.writeByte(0x4000 + i, 0x99);
      setDcb(m, { command: 0x57, buffer: 0x4000, length: 64, sector: 6 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x8a);
      setDcb(m, { command: 0x57, buffer: 0x4000, length: 256, sector: 6 });
      callSio(m);
      expect(m.memory.readByte(0x0303)).toBe(0x8a);
      expect(m.services.disks!.readSector(0x31, 6)![0]).toBe(6);
    } finally {
      m.destroy();
    }
  });
});

/**
 * What a call leaves behind, and which calls are left to the OS.
 *
 * Expected values were read from Atari's own SIO routine: the same calls run
 * in the 400/800 OS (revisions A and B) and the XL OS (revisions 10 and 1-4)
 * against a drive on the bit-level bus, with memory, registers, POKEY and the
 * PIA compared before and after. The addresses in the comments are revision
 * B's, where the instruction that does it can be read.
 */

/** LDA #0 / STA $0317 / RTS: the OS's timer 1 routine, which clears TIMFLG. */
const TIMER_ROUTINE = [0xa9, 0x00, 0x8d, 0x17, 0x03, 0x60];

/** A machine as the OS leaves it once booted: no BREAK, the OS's own serial
 *  handlers, vertical blank on, and a ROM with its timer routine at `at`. */
function readyMachine(model: AtariModel = 'atari800', at = 0xebec): AtariMachine {
  const m = new AtariMachine(model, null);
  const rom = new Uint8Array(m.memory.osRom.length);
  rom.set(TIMER_ROUTINE, at - m.memory.osBase);
  m.services.roms.installSystemRom(rom);
  m.services.disks!.insert('a', makeAtr(), 'test.atr');
  const w = (addr: number, value: number) => m.memory.writeByte(addr, value);
  w(0x0010, 0xc0);
  w(0x0011, 0xff); // BRKKEY: not pressed
  w(0x0232, 0x03);
  for (const vector of [0x020a, 0x020c, 0x020e, 0x0216]) { w(vector, 0x0f); w(vector + 1, 0xeb); }
  w(0xd40e, 0x40);
  m.cpu.p = 0x34; // interrupts masked, as after a reset
  return m;
}

/** A DCB with its direction bits ($40 receive, $80 send) and DTIMLO of 7. */
function call(m: AtariMachine, dcb: Dcb, direction: number): void {
  setDcb(m, dcb);
  m.memory.writeByte(0x0303, direction);
  m.memory.writeByte(0x0306, 7);
}

const word = (m: AtariMachine, addr: number) => m.memory.readByte(addr) | (m.memory.readByte(addr + 1) << 8);

describe('atari native SIO: what a disk call leaves behind', () => {
  it('returns with A 0, X $FE, carry set and interrupts enabled', () => {
    for (const [sector, status, negative] of [[19, 0x01, 0], [0, 0x8b, 0x80]] as const) {
      const m = readyMachine();
      try {
        call(m, { command: 0x52, buffer: 0x4000, length: 128, sector }, 0x40);
        m.cpu.a = 0x11;
        m.cpu.x = 0x22;
        callSio(m);
        expect([m.cpu.a, m.cpu.x, m.cpu.y]).toEqual([0x00, 0xfe, status]); // $EC5F, $EA10
        expect(m.cpu.p & 0x87).toBe(0x01 | negative); // N, I, Z, C
        expect(m.cpu.sp).toBe(0xff);
      } finally {
        m.destroy();
      }
    }
  });

  it('leaves POKEY receiving at 19200 baud, silent, with the serial interrupts off', () => {
    const m = readyMachine();
    try {
      m.memory.writeByte(0x0010, 0xf8);
      m.memory.writeByte(0xd20e, 0xf8);
      for (let c = 0; c < 4; c++) m.memory.writeByte(0xd201 + c * 2, 0xa8);
      call(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40);
      callSio(m);
      expect([m.pokey.audf[2], m.pokey.audf[3]]).toEqual([0x28, 0x00]); // $E978
      expect([...m.pokey.audc]).toEqual([0, 0, 0, 0]);
      expect(m.pokey.audctl).toBe(0x28);
      expect(m.memory.readByte(0x0232)).toBe(0x13); // SSKCTL
      expect(m.pokey.skctl).toBe(0x13);
      expect(m.memory.readByte(0x0010)).toBe(0xc0); // POKMSK: bits 3-5 clear
      expect(m.pokey.irqen).toBe(0xc0);
      expect(m.memory.readByte(0xd303)).toBe(0x3c); // COMMAND released
      expect(m.memory.readByte(0x0042)).toBe(0); // CRITIC
      expect(m.memory.readByte(0x030f)).toBe(0); // CASFLG
    } finally {
      m.destroy();
    }
  });

  it('leaves BUFR and BFEN past the data, and CHKSUM its checksum', () => {
    const m = readyMachine();
    try {
      call(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40);
      callSio(m);
      expect(word(m, 0x0032)).toBe(0x4080);
      expect(word(m, 0x0034)).toBe(0x4080);
      // 128 bytes of 19 are $0980; $80 + the nine carries is $89.
      expect(m.memory.readByte(0x0031)).toBe(0x89);
    } finally {
      m.destroy();
    }
  });

  it("leaves the pointers at the drive's one-byte answer when no data came", () => {
    // [device unit, sector, protected] -> CHKSUM, BUFR: COMPLETE, NAK, ERROR, silence.
    for (const [unit, sector, protect, checksum, bufr] of [
      [1, 6, false, 0x43, 0x023f],
      [1, 0, false, 0x4e, 0x023f],
      [1, 6, true, 0x45, 0x023f],
      [3, 6, false, 0x00, 0x023e],
    ] as const) {
      const m = readyMachine();
      try {
        m.services.disks!.setWriteProtect('a', protect);
        call(m, { unit, command: 0x57, buffer: 0x4000, length: 128, sector }, 0x80);
        callSio(m);
        expect([m.memory.readByte(0x0031), word(m, 0x0032), word(m, 0x0034)]).toEqual([checksum, bufr, 0x023f]);
      } finally {
        m.destroy();
      }
    }
  });

  it("leaves timer 1 counting towards the fitted OS's own routine", () => {
    // Revision B has it at $EBEC, the 1200XL at $EA2E and the 800XL at $EC11.
    for (const [model, at] of [['atari800', 0xebec], ['atari1200xl', 0xea2e], ['atari800xl', 0xec11]] as const) {
      const m = readyMachine(model, at);
      try {
        call(m, { command: 0x57, buffer: 0x4000, length: 128, sector: 19 }, 0x80);
        callSio(m);
        expect(word(m, 0x0226)).toBe(at);
        expect(word(m, 0x0218)).toBe(7 * 64); // DTIMLO counts 64 frames a step
        expect(m.memory.readByte(0x0317)).toBe(1);
        // No drive: it ran out, and TIMFLG says so.
        call(m, { unit: 3, command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40);
        callSio(m);
        expect(word(m, 0x0218)).toBe(0);
        expect(m.memory.readByte(0x0317)).toBe(0);
        // Refused: the two frames allowed for the answer.
        call(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 0 }, 0x40);
        callSio(m);
        expect(word(m, 0x0218)).toBe(2);
      } finally {
        m.destroy();
      }
    }
  });

  it("leaves the serial handlers' flags as each outcome does", () => {
    // BUFRFL, RECVDN, XMTDON, CHKSNT, NOCKSM ($38-$3C), measured on revisions
    // A and B and the 1200XL's and 800XL's.
    for (const [name, dcb, direction, flags] of [
      ['read', {}, 0x40, [0xff, 0xff, 0xff, 0xff, 0x00]],
      ['write', { command: 0x57 }, 0x80, [0x00, 0xff, 0xff, 0xff, 0x00]],
      ['NAK', { sector: 0 }, 0x40, [0x00, 0xff, 0xff, 0xff, 0x00]],
      ['no drive', { unit: 3 }, 0x40, [0x00, 0x00, 0xff, 0xff, 0xff]],
      ['DBYT short', { length: 64 }, 0x40, [0xff, 0xff, 0xff, 0xff, 0x00]],
      ['DBYT one long', { length: 129 }, 0x40, [0xff, 0x00, 0xff, 0xff, 0x00]],
      ['DBYT long', { length: 256 }, 0x40, [0x00, 0x00, 0xff, 0xff, 0x00]],
    ] as const) {
      const m = readyMachine();
      try {
        for (let a = 0x38; a <= 0x3c; a++) m.memory.writeByte(a, 0x5a);
        call(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 19, ...dcb }, direction);
        callSio(m);
        expect([...m.memory.readBlock(0x38, 5)], name).toEqual(flags);
      } finally {
        m.destroy();
      }
    }
  });

  it('leaves timer 1 alone when the OS has no such routine, but sets TIMFLG', () => {
    const m = readyMachine();
    try {
      m.services.roms.installSystemRom(new Uint8Array(ATARI_OS_SIZE));
      m.memory.writeByte(0x0226, 0x34);
      m.memory.writeByte(0x0227, 0x12);
      m.memory.writeByte(0x0218, 9);
      call(m, { command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40);
      callSio(m);
      expect(m.memory.readByte(0x0317)).toBe(1);
      call(m, { unit: 3, command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40);
      callSio(m);
      expect(m.memory.readByte(0x0317)).toBe(0); // no drive: the wait ran out
      expect(word(m, 0x0226)).toBe(0x1234);
      expect(word(m, 0x0218)).toBe(9);
    } finally {
      m.destroy();
    }
  });

  it('stores one byte for a DBYT of 0, which the OS counts after moving it', () => {
    const m = readyMachine();
    try {
      m.memory.writeByte(0x4001, 0x77);
      call(m, { command: 0x52, buffer: 0x4000, length: 0, sector: 19 }, 0x40);
      callSio(m);
      expect(m.memory.readByte(0x4000)).toBe(19);
      expect(m.memory.readByte(0x4001)).toBe(0x77);
      expect(word(m, 0x0032)).toBe(0x4001);
      expect(word(m, 0x0034)).toBe(0x4000);
    } finally {
      m.destroy();
    }
  });
});

describe('atari native SIO: what a recorder call leaves behind', () => {
  /** A 131-byte tape record and its checksum. */
  function tape(spoil = 0): Uint8Array {
    const data = new Uint8Array(132);
    data.set([0x55, 0x55, 0xfc]);
    data.fill(0x21, 3, 131);
    data[131] = sioChecksum(data, 131) ^ spoil;
    return writeAtariCas({ description: '', records: [{ data, baud: 600, gapMs: 20000 }] });
  }

  it('a read leaves POKEY at the measured rate, and the motor as AUX2 asks', () => {
    expect(parseAtariCas(tape())).not.toBeNull();
    for (const [aux, pactl] of [[0x8000, 0x34], [0x0000, 0x3c]] as const) {
      const m = readyMachine();
      try {
        m.services.tape!.mount(tape(), 'test.cas');
        call(m, { device: 0x60, unit: 0, command: 0x52, buffer: 0x4000, length: 131, sector: aux }, 0x40);
        callSio(m);
        expect(m.cpu.y).toBe(0x01);
        expect(m.memory.readByte(0x030f)).toBe(0xff); // CASFLG
        expect(m.memory.readByte(0xd302)).toBe(pactl);
        expect(m.pokey.skctl).toBe(0x13);
        // 600 baud is 1789773 / (2 x 600) - 7 = 1484 = $5CC on an NTSC machine
        // (the OS's own timing of the same tape came to $5BE-$5D4).
        const rate = m.pokey.audf[2] | (m.pokey.audf[3] << 8);
        expect(Math.abs(rate - 0x5cc)).toBeLessThan(0x20);
        expect(word(m, 0x02ee)).toBe(rate); // CBAUDL/H
        expect(word(m, 0x0032)).toBe(0x4083);
      } finally {
        m.destroy();
      }
    }
  });

  it('does not check the first record read after a drive that never answered', () => {
    // The silent drive leaves NOCKSM set, and the receive handler ($EB5A) then
    // ends the frame at its last data byte. Measured on revision B and on XL
    // revision 2: status 1 for a bad record then, $8F after a drive that answers.
    for (const [unit, status, bufrfl] of [[3, 0x01, 0x00], [1, 0x8f, 0xff]] as const) {
      const m = readyMachine();
      try {
        m.services.tape!.mount(tape(0x10), 'test.cas');
        call(m, { unit, command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40);
        callSio(m);
        call(m, { device: 0x60, unit: 0, command: 0x52, buffer: 0x4000, length: 131 }, 0x40);
        callSio(m);
        expect(m.cpu.y).toBe(status);
        expect([m.memory.readByte(0x38), m.memory.readByte(0x39), m.memory.readByte(0x3c)]).toEqual([bufrfl, 0xff, 0x00]);
      } finally {
        m.destroy();
      }
    }
  });

  it('a write leaves POKEY set for two-tone at 600 baud', () => {
    const m = readyMachine();
    try {
      call(m, { device: 0x60, unit: 0, command: 0x57, buffer: 0x4000, length: 131, sector: 0x8000 }, 0x80);
      callSio(m);
      expect(m.cpu.y).toBe(0x01);
      expect([...m.pokey.audf]).toEqual([0x05, 0x07, 0xcc, 0x05]);
      expect(m.pokey.skctl).toBe(0x2b);
      expect(m.memory.readByte(0x0232)).toBe(0x2b);
      expect(m.memory.readByte(0xd302)).toBe(0x34);
      expect(word(m, 0x0032)).toBe(0x4084); // one past BFEN, for the checksum
      expect(word(m, 0x0034)).toBe(0x4083);
      expect(word(m, 0x0218)).toBe(0);
    } finally {
      m.destroy();
    }
  });
});

describe('atari native SIO: calls left to the OS', () => {
  const read = { command: 0x52, buffer: 0x4000, length: 128, sector: 19 };

  function claims(change: (m: AtariMachine) => void, dcb: Dcb = read, direction = 0x40, model: AtariModel = 'atari800'): boolean {
    const m = readyMachine(model);
    try {
      call(m, dcb, direction);
      change(m);
      return m.sio.claims();
    } finally {
      m.destroy();
    }
  }
  const nothing = () => {};

  it('serves plain calls: read, write, status, verify, an absent drive, a refused command', () => {
    expect(claims(nothing)).toBe(true);
    expect(claims(nothing, { ...read, command: 0x57 }, 0x80)).toBe(true);
    expect(claims(nothing, { command: 0x53, buffer: 0x02ea, length: 4 })).toBe(true); // to DVSTAT
    expect(claims(nothing, { ...read, command: 0x56, length: 0 }, 0)).toBe(true);
    expect(claims(nothing, { ...read, unit: 3 })).toBe(true);
    expect(claims(nothing, { ...read, command: 0x42 }, 0)).toBe(true);
  });

  it('leaves it a call made with BREAK pressed, which it ends with status 128 ($EDA0)', () => {
    expect(claims(m => m.memory.writeByte(0x0011, 0))).toBe(false);
  });

  it('leaves it a call made in decimal mode, which spoils its checksums', () => {
    expect(claims(m => { m.cpu.p |= 0x08; })).toBe(false);
  });

  it("leaves it a call when a program's own code is on a serial interrupt", () => {
    for (const vector of [0x020a, 0x020c, 0x020e, 0x0216]) {
      expect(claims(m => { m.memory.writeByte(vector, 0x00); m.memory.writeByte(vector + 1, 0x06); })).toBe(false);
      // The XL's OS runs down to $C000, which is RAM or a cartridge on an 800.
      const at = (m: AtariMachine) => m.memory.writeByte(vector + 1, 0xc1);
      expect(claims(at)).toBe(false);
      expect(claims(at, read, 0x40, 'atari800xl')).toBe(true);
    }
  });

  it('leaves it a call an XL parallel bus device may take ($0247), a line buffer byte on the 800', () => {
    const device = (m: AtariMachine) => m.memory.writeByte(0x0247, 0x01);
    expect(claims(device, read, 0x40, 'atari800xl')).toBe(false);
    expect(claims(device)).toBe(true);
  });

  it('leaves it a call whose DSTATS bits do not match the command', () => {
    // It sends a data frame if bit 7 is set and takes one if bit 6 is ($E9C6).
    for (const direction of [0x00, 0x80, 0xc0]) expect(claims(nothing, read, direction)).toBe(false);
    for (const direction of [0x00, 0x40, 0xc0]) expect(claims(nothing, { ...read, command: 0x57 }, direction)).toBe(false);
    expect(claims(nothing, { ...read, command: 0x56 }, 0x40)).toBe(false);
  });

  it('leaves it a write that is not one sector long', () => {
    for (const length of [0, 64, 129, 256]) expect(claims(nothing, { ...read, command: 0x57, length }, 0x80)).toBe(false);
  });

  it('leaves it a transfer over the memory SIO itself is using', () => {
    for (const buffer of [0x0000, 0x0030, 0x0180, 0x0200, 0x0290, 0x02f0, 0x0310, 0xcfc0, 0xd000]) {
      expect(claims(nothing, { ...read, buffer })).toBe(false);
    }
    for (const buffer of [0x0320, 0x0400, 0xcf80, 0xd800]) expect(claims(nothing, { ...read, buffer })).toBe(true);
  });

  it('serves any call before the OS has set its interrupt vectors', () => {
    expect(claims((m) => {
      for (let a = 0x020a; a < 0x0218; a++) m.memory.writeByte(a, 0);
      m.memory.writeByte(0x0011, 0);
    })).toBe(true);
  });

  it('leaves it recorder reads when the instant loader is off, but never writes', () => {
    const tape = { device: 0x60, unit: 0, command: 0x52, buffer: 0x0400, length: 131 };
    const slow = (m: AtariMachine) => { m.sio.cassetteFastPath = false; };
    expect(claims(nothing, tape)).toBe(true);
    expect(claims(slow, tape)).toBe(false);
    expect(claims(slow, { ...tape, command: 0x57 }, 0x80)).toBe(true);
  });

  it('leaves it a recorder call whose command and DSTATS disagree: it goes by bit 7 ($EB80)', () => {
    const tape = { device: 0x60, unit: 0, command: 0x52, buffer: 0x0400, length: 131 };
    expect(claims(nothing, tape, 0x80)).toBe(false);
    expect(claims(nothing, { ...tape, command: 0x57 }, 0x40)).toBe(false);
  });
});

/**
 * The same calls through Atari's own SIO routine and through the fast path,
 * compared. Needs its OS ROM, which is not shipped: looked up as atariosb.rom
 * in ATARI_ROM_DIR, else mcp/.cache/, and skipped without it.
 */
const OS_B = resolve(process.env.ATARI_ROM_DIR ?? resolve(__dirname, '../../mcp/.cache'), 'atariosb.rom');

describe.skipIf(!existsSync(OS_B))("atari native SIO against Atari's own routine (revision B)", () => {
  /** Boot a disk whose boot sector loops, so the OS is up and idle. */
  function booted(): AtariMachine {
    const m = new AtariMachine('atari800', null);
    m.services.roms.installSystemRom(new Uint8Array(readFileSync(OS_B)));
    const atr = makeAtr();
    atr.set([0, 1, 0x00, 0x07, 0x06, 0x07, 0x4c, 0x06, 0x07], ATR_HEADER_SIZE);
    m.services.disks!.insert('a', atr, 'test.atr');
    m.setSpeedMultiplier(0);
    m.reset();
    for (let f = 0; f < 2500 && (m.cpu.pc < 0x0700 || m.cpu.pc > 0x0710); f++) m.tick();
    expect(m.cpu.pc >> 8).toBe(0x07);
    return m;
  }

  /** JSR SIOV from $0600 and run until it is back. */
  function run(m: AtariMachine, dcb: Dcb, direction: number): Record<string, number[]> {
    for (let i = 0; i < 0x100; i++) m.memory.writeByte(0x4000 + i, 0x77);
    call(m, dcb, direction);
    [0x20, 0x59, 0xe4, 0x4c, 0x03, 0x06].forEach((b, i) => m.memory.writeByte(0x0600 + i, b));
    m.cpu.sp = 0xf0;
    m.cpu.p = 0x30;
    m.cpu.pc = 0x0600;
    for (let f = 0; f < 3000 && m.cpu.pc !== 0x0603; f++) m.tick();
    expect(m.cpu.pc).toBe(0x0603);
    const at = (...addrs: number[]) => addrs.map(a => m.memory.readByte(a));
    return {
      registers: [m.cpu.a, m.cpu.x, m.cpu.y, m.cpu.p & 0xef, m.cpu.sp],
      variables: at(0x10, 0x11, 0x42, 0x0226, 0x0227, 0x0232, 0x0303, 0x030f, 0x0317),
      serial: at(...SERIAL),
      pokey: [...m.pokey.audf, ...m.pokey.audc, m.pokey.audctl, m.pokey.skctl, m.pokey.irqen],
      pia: at(0xd302, 0xd303),
      buffer: [...m.memory.readBlock(0x4000, 0x100)],
    };
  }

  /** What the serial handlers read and write, POKMSK and STATUS included. */
  const SERIAL = [0x10, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x38, 0x39, 0x3a, 0x3b, 0x3c];

  /** Enter a serial handler through its vector as the OS's IRQ dispatcher does
   *  (the interrupt's return address and flags, and A, on the stack), with $5A
   *  in SERIN and no framing error; what it leaves, and the bytes it sends. */
  function interrupt(m: AtariMachine, vector: number): number[] {
    // SEI ; push $0630 and P ; STA SKRES ; push A ; JMP (vector)
    [0x78, 0xa9, 0x06, 0x48, 0xa9, 0x30, 0x48, 0x08, 0x8d, 0x0a, 0xd2, 0x48, 0x6c, vector & 0xff, vector >> 8]
      .forEach((b, i) => m.memory.writeByte(0x0610 + i, b));
    [0x4c, 0x30, 0x06].forEach((b, i) => m.memory.writeByte(0x0630 + i, b));
    m.pokey.serin = 0x5a;
    const sent: number[] = [];
    const write = m.pokey.writeReg.bind(m.pokey);
    m.pokey.writeReg = (addr, value) => { if ((addr & 0x0f) === 0x0d) sent.push(value); write(addr, value); };
    m.cpu.sp = 0xe0;
    m.cpu.pc = 0x0610;
    m.tick();
    m.pokey.writeReg = write;
    expect(m.cpu.pc).toBe(0x0630);
    const stored = vector === 0x020a ? [m.memory.readByte(word(m, 0x32) - 1)] : [];
    return [...SERIAL.map(a => m.memory.readByte(a)), ...stored, -1, ...sent];
  }

  it('ends every kind of call in the same state, its serial handlers included', () => {
    const os = booted();
    const fast = booted();
    try {
      const served = fast.sio.claims.bind(fast.sio);
      let calls = 0;
      os.sio.claims = () => false;
      fast.sio.claims = () => { const ok = served(); if (ok) calls++; return ok; };
      const cases: [Dcb, number][] = [
        [{ command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40],
        [{ command: 0x53, buffer: 0x4000, length: 4 }, 0x40],
        [{ command: 0x56, buffer: 0x4000, length: 0, sector: 19 }, 0],
        [{ command: 0x52, buffer: 0x4000, length: 128, sector: 0 }, 0x40],   // NAK
        [{ command: 0x52, buffer: 0x4000, length: 64, sector: 19 }, 0x40],   // checksum
        [{ command: 0x52, buffer: 0x4000, length: 129, sector: 19 }, 0x40],  // timeout
        [{ command: 0x52, buffer: 0x4000, length: 256, sector: 19 }, 0x40],  // timeout, buffer not full
        [{ unit: 3, command: 0x52, buffer: 0x4000, length: 128, sector: 19 }, 0x40], // no drive
      ];
      for (const [dcb, direction] of cases) {
        expect(run(fast, dcb, direction)).toEqual(run(os, dcb, direction));
        // VSEROR, VSEROC, then VSERIN twice: a byte and, where due, a checksum.
        for (const vector of [0x020c, 0x020e, 0x020a, 0x020a]) {
          expect(interrupt(fast, vector), `vector $${vector.toString(16)}`).toEqual(interrupt(os, vector));
        }
      }
      expect(calls).toBe(cases.length);
    } finally {
      os.destroy();
      fast.destroy();
    }
  }, 60_000);
});

describe('atari SIO trap', () => {
  it('services a JSR to the OS SIO entry and returns to the next instruction', () => {
    const m = new AtariMachine('atari800', null);
    const rom = new Uint8Array(ATARI_OS_SIZE);
    // $E000: JSR SIOV ($E459) ; LDA #$42 ; STA $10 ; JMP $E007
    rom.set([0x20, 0x59, 0xe4, 0xa9, 0x42, 0x85, 0x10, 0x4c, 0x07, 0xe0], 0x800);
    rom[0x27fc] = 0x00;
    rom[0x27fd] = 0xe0;
    try {
      m.services.roms.installSystemRom(rom);
      m.services.disks!.insert('a', makeAtr(), 'test.atr');
      m.reset();
      m.setSpeedMultiplier(0);
      m.memory.writeByte(0x0011, 1); // BRKKEY: no BREAK pending, as the OS leaves it
      setDcb(m, { command: 0x52, buffer: 0x3000, length: 128, sector: 3 });
      m.tick();
      expect(m.memory.readByte(0x0010)).toBe(0x42);
      expect(m.memory.readByte(0x3000)).toBe(3);
      expect(m.memory.readByte(0x0303)).toBe(0x01);
    } finally {
      m.destroy();
    }
  });

  it('leaves $E459 alone when an XL has its OS ROM switched out', () => {
    // With PORTB bit 0 clear the RAM under the OS shows, and a program
    // (Turbo-BASIC XL) can keep its own code there.
    const m = new AtariMachine('atari800xl', null);
    try {
      m.services.roms.installSystemRom(new Uint8Array(ATARI_XL_OS_SIZE));
      m.services.disks!.insert('a', makeAtr(), 'test.atr');
      m.reset();
      m.setSpeedMultiplier(0);
      m.memory.setPortB(0xfe);
      // $E459 (RAM): LDA #$77 ; STA $11 ; RTS
      [0xa9, 0x77, 0x85, 0x11, 0x60].forEach((b, i) => m.memory.writeByte(0xe459 + i, b));
      // $0600: JSR $E459 ; LDA #$42 ; STA $10 ; JMP $0607
      [0x20, 0x59, 0xe4, 0xa9, 0x42, 0x85, 0x10, 0x4c, 0x07, 0x06].forEach((b, i) => m.memory.writeByte(0x0600 + i, b));
      setDcb(m, { command: 0x52, buffer: 0x3000, length: 128, sector: 3 });
      m.cpu.pc = 0x0600;
      m.tick();
      expect(m.memory.readByte(0x0011)).toBe(0x77); // the RAM code ran
      expect(m.memory.readByte(0x0010)).toBe(0x42);
      expect(m.memory.readByte(0x3000)).toBe(0);    // no sector was read
    } finally {
      m.destroy();
    }
  });
});
