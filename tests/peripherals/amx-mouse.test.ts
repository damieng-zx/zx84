/**
 * AMX Mouse — Z80-PIO state machine and movement queueing.
 *
 * The PIO control protocol (Z80-PIO datasheet, Zilog UM008011):
 *   • Bit 0 = 0  → interrupt vector load (top 7 bits, bit 0 forced to 0).
 *   • Bits 3:0 = 1111 → mode-select. If mode 3 (bits 7:6 = 11), the next
 *     byte written is the I/O direction mask.
 *   • Bits 3:0 = 0111 → interrupt-control word. If bit 4 set, the next
 *     byte written is the interrupt mask.
 *   • Bits 3:0 = 0011 → interrupt enable word; D7 sets the enable flip-flop.
 *
 * Delivery to a running program is tested on a whole Spectrum in
 * amx-mouse-delivery.test.ts; here we cover state and pure logic.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AmxMouse } from '@/machines/spectrum/peripherals/amx-mouse.ts';
import { Z80 } from '@/cores/z80.ts';
import { IOActivity } from '@/machines/spectrum/spectrum.ts';

const FRAME_LEN = 69888;

/** A Z80 with interrupts on, in IM 2: the port with vector 0x40 has its handler
 *  at 0x8040, 0x42 at 0x8042 and so on. */
function makeCpu(): Z80 {
  const cpu = new Z80();
  const mem = new Uint8Array(0x10000);
  cpu.read8 = (a: number) => mem[a & 0xFFFF];
  cpu.write8 = (a: number, v: number) => { mem[a & 0xFFFF] = v & 0xFF; };
  for (let v = 0; v < 256; v += 2) { mem[0x4000 + v] = v; mem[0x4001 + v] = 0x80; }
  cpu.iff1 = cpu.iff2 = true;
  cpu.im = 2;
  cpu.i = 0x40;
  cpu.sp = 0xFF00;
  cpu.pc = 0xC000;
  return cpu;
}

/** Offer a frame's first steps, all due by its end, and say where the CPU went. */
function offer(m: AmxMouse, cpu = makeCpu(), activity = new IOActivity()): number {
  m.beginFrame(cpu.tStates, FRAME_LEN);
  cpu.tStates += FRAME_LEN;
  m.service(cpu, activity);
  return cpu.pc;
}

describe('AmxMouse — initial state', () => {
  it('defaults: disabled, buttons released, no pending movement, no vectors', () => {
    const m = new AmxMouse();
    expect(m.enabled).toBe(false);
    expect(m.buttons).toBe(0xFF);
    expect(m.dirX).toBe(0);
    expect(m.dirY).toBe(0);
    expect(m.pioVectorA).toBe(0);
    expect(m.pioVectorB).toBe(0);
    expect(m.pendingX).toBe(0);
    expect(m.pendingY).toBe(0);
  });
});

describe('AmxMouse — buttons (active-low: LMB=bit6, MMB=bit5, RMB=bit7)', () => {
  let m: AmxMouse;
  beforeEach(() => { m = new AmxMouse(); });

  it('LMB press clears bit 6', () => {
    m.setButton(0, true);
    expect(m.buttons).toBe(0xFF & ~0x40);
  });
  it('MMB press clears bit 5', () => {
    m.setButton(1, true);
    expect(m.buttons).toBe(0xFF & ~0x20);
  });
  it('RMB press clears bit 7', () => {
    m.setButton(2, true);
    expect(m.buttons).toBe(0xFF & ~0x80);
  });
  it('release restores the bit; unknown buttons ignored', () => {
    m.setButton(0, true);
    m.setButton(2, true);
    expect(m.buttons).toBe(0xFF & ~0xC0);
    m.setButton(0, false);
    expect(m.buttons).toBe(0xFF & ~0x80);
    m.setButton(7, true); // unknown
    expect(m.buttons).toBe(0xFF & ~0x80);
  });
});

describe('AmxMouse — queueMovement', () => {
  it('accumulates signed dx/dy', () => {
    const m = new AmxMouse();
    m.queueMovement(5, -3);
    m.queueMovement(2, 4);
    expect(m.pendingX).toBe(7);
    expect(m.pendingY).toBe(1);
  });
});

describe('AmxMouse — PIO control state machine', () => {
  let m: AmxMouse;
  beforeEach(() => { m = new AmxMouse(); });

  it('interrupt-vector load: bit 0 clear → top 7 bits stored, bit 0 forced 0', () => {
    m.pioControlWrite('A', 0x42); // even — bit 0 clear
    expect(m.pioVectorA).toBe(0x42);
    m.pioControlWrite('A', 0xFE);
    expect(m.pioVectorA).toBe(0xFE);
    // Should not affect port B
    expect(m.pioVectorB).toBe(0);
  });

  it('separate vectors for A and B', () => {
    m.pioControlWrite('A', 0x20);
    m.pioControlWrite('B', 0x40);
    expect(m.pioVectorA).toBe(0x20);
    expect(m.pioVectorB).toBe(0x40);
  });

  it('mode-3 select consumes next write as I/O direction mask', () => {
    // 0xCF = 11_00_1111 → mode-select word, mode 3 (bits 7:6=11)
    m.pioControlWrite('A', 0xCF);
    // The next write is the I/O mask — must NOT be treated as a vector.
    m.pioControlWrite('A', 0xAA);
    expect(m.pioVectorA).toBe(0); // unchanged
    // And state should have returned to normal — next vector write lands.
    m.pioControlWrite('A', 0x10);
    expect(m.pioVectorA).toBe(0x10);
  });

  it('mode-0/1/2 select does NOT consume a follow-up byte', () => {
    // 0x0F = 00_00_1111 → mode 0 select
    m.pioControlWrite('A', 0x0F);
    // Next byte is a fresh vector, not an I/O mask
    m.pioControlWrite('A', 0x80);
    expect(m.pioVectorA).toBe(0x80);
  });

  it('mode-3 select for port B consumes next write as I/O direction mask', () => {
    m.pioControlWrite('B', 0xCF); // mode 3 select for B
    m.pioControlWrite('B', 0xAA); // I/O mask — must NOT be a vector
    expect(m.pioVectorB).toBe(0);
    m.pioControlWrite('B', 0x10);
    expect(m.pioVectorB).toBe(0x10);
  });

  it('other control word (odd bit-0, not mode/int-ctrl/int-enable nibble) is silently ignored', () => {
    m.pioControlWrite('A', 0x05); // bits 3:0 = 0101 — undefined control word
    expect(m.pioVectorA).toBe(0);
    // State remains normal — a vector write lands immediately after.
    m.pioControlWrite('A', 0x20);
    expect(m.pioVectorA).toBe(0x20);
  });

  it('interrupt-control word with bit 4 set consumes next byte as int-mask', () => {
    // 0x17 = ...10111 → int-ctrl + bit 4 set → expect mask byte to follow
    m.pioControlWrite('B', 0x17);
    m.pioControlWrite('B', 0xFF);     // mask byte — must be absorbed
    expect(m.pioVectorB).toBe(0);
    // State returns to normal — vector write lands again.
    m.pioControlWrite('B', 0x22);
    expect(m.pioVectorB).toBe(0x22);
  });

  it('interrupt-control word with bit 4 set for port A consumes next byte as int-mask', () => {
    m.pioControlWrite('A', 0x17); // int-ctrl + bit 4 → expect mask byte on A
    m.pioControlWrite('A', 0xFF); // mask byte — must be absorbed
    expect(m.pioVectorA).toBe(0);
    m.pioControlWrite('A', 0x22);
    expect(m.pioVectorA).toBe(0x22);
  });

  it('interrupt-control word without bit 4 set does NOT consume the next byte', () => {
    m.pioControlWrite('A', 0x07);   // int-ctrl, no mask follow
    m.pioControlWrite('A', 0x80);   // treated as vector
    expect(m.pioVectorA).toBe(0x80);
  });
});

describe('AmxMouse — interrupt enable (Zilog UM0081)', () => {
  let m: AmxMouse;
  beforeEach(() => {
    m = new AmxMouse();
    m.pioControlWrite('A', 0x40);
    m.pioControlWrite('B', 0x42);
  });

  it('both ports power up disabled: movement interrupts nothing', () => {
    m.queueMovement(3, -2);
    expect(offer(m)).toBe(0xC000);
  });

  it.each([
    ['enable word', 0x83],
    ['control word', 0x87],
  ])('the interrupt %s arms the addressed port only', (_name, word) => {
    m.pioControlWrite('A', word);
    m.queueMovement(0, 1);
    expect(offer(m)).toBe(0xC000);
    m.queueMovement(1, 0);
    expect(offer(m)).toBe(0x8040);
  });

  it.each([
    ['enable word', 0x03],
    ['control word', 0x07],
  ])('the interrupt %s with D7=0 disarms the addressed port only', (_name, word) => {
    m.pioControlWrite('A', 0x83);
    m.pioControlWrite('B', 0x83);
    m.pioControlWrite('A', word);
    m.queueMovement(1, 1);
    expect(offer(m)).toBe(0x8042);
  });

  it('the enable word consumes no follow-up byte (the next write is a fresh vector)', () => {
    m.pioControlWrite('B', 0x83);
    m.pioControlWrite('B', 0x60);
    expect(m.pioVectorB).toBe(0x60);
  });
});

describe('AmxMouse — service', () => {
  let m: AmxMouse;
  beforeEach(() => {
    m = new AmxMouse();
    for (const [port, vector] of [['A', 0x40], ['B', 0x42]] as const) {
      m.pioControlWrite(port, vector);
      m.pioControlWrite(port, 0x83);
    }
  });

  it.each([
    ['right', 1, 0, 'dirX', 0],
    ['left', -1, 0, 'dirX', 1],
    ['up', 0, -1, 'dirY', 0],
    ['down', 0, 1, 'dirY', 1],
  ] as const)('%s: takes one step from the queue and sets its direction bit', (_name, dx, dy, bit, want) => {
    m[bit] = 1 - want;
    m.queueMovement(dx * 3, dy * 3);
    const activity = new IOActivity();
    offer(m, makeCpu(), activity);
    expect(m[bit]).toBe(want);
    expect([m.pendingX, m.pendingY]).toEqual([dx * 2, dy * 2]);
    expect(activity.mouseReads).toBe(1);
  });

  it('keeps a step the CPU refuses, and offers it again', () => {
    const cpu = makeCpu();
    cpu.iff1 = false;
    m.queueMovement(1, 0);
    expect(offer(m, cpu)).toBe(0xC000);
    expect(m.pendingX).toBe(1);
    cpu.iff1 = true;
    m.service(cpu, new IOActivity());
    expect(cpu.pc).toBe(0x8040);
    expect(m.pendingX).toBe(0);
  });

  it('does nothing before a step is due', () => {
    const cpu = makeCpu();
    m.queueMovement(1, 1);
    m.beginFrame(cpu.tStates, FRAME_LEN);
    cpu.tStates += FRAME_LEN / 2 - 1;      // one step an axis: due half-way
    m.service(cpu, new IOActivity());
    expect(cpu.pc).toBe(0xC000);
    cpu.tStates += 1;
    m.service(cpu, new IOActivity());
    expect(cpu.pc).toBe(0x8040);
  });

  it('caps the queue at 200 steps an axis', () => {
    m.queueMovement(5000, -5000);
    m.beginFrame(0, FRAME_LEN);
    expect([m.pendingX, m.pendingY]).toEqual([200, -200]);
  });
});

describe('AmxMouse — reset', () => {
  it('clears mutable hardware state, leaves enabled untouched', () => {
    const m = new AmxMouse();
    m.enabled = true;
    m.buttons = 0;
    m.dirX = 1; m.dirY = 1;
    m.pioVectorA = 0x42; m.pioVectorB = 0x22;
    m.queueMovement(50, -50);
    m.pioControlWrite('A', 0x83);
    offer(m);                     // port A's handler is running
    m.pioControlWrite('A', 0xCF); // park in await_io

    m.reset();
    expect(m.enabled).toBe(true);
    expect(m.buttons).toBe(0xFF);
    expect(m.dirX).toBe(0);
    expect(m.dirY).toBe(0);
    expect(m.pioVectorA).toBe(0);
    expect(m.pioVectorB).toBe(0);
    expect(m.pendingX).toBe(0);
    expect(m.pendingY).toBe(0);

    // Post-reset the state machine is back to 'normal' — a vector write lands.
    m.pioControlWrite('A', 0x40);
    expect(m.pioVectorA).toBe(0x40);

    // Interrupts are off again, and no handler is thought to be running.
    m.queueMovement(1, 0);
    expect(offer(m)).toBe(0xC000);
    m.pioControlWrite('A', 0x83);
    expect(offer(m)).toBe(0x8040);
  });
});
