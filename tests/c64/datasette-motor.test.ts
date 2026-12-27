/**
 * The Datasette's motor, on the deck the Commodore machines share.
 *
 * The motor drives a flywheel, so the tape cannot stop dead. Robozone's music
 * writes $25 to the 6510 port (motor off) for about 1,200 cycles in every
 * frame while its loader reads, and a real tape doesn't notice. The KERNAL
 * allows the motor about a third of a second to settle, which bounds the
 * run-on from above.
 */

import { describe, it, expect } from 'vitest';
import { CbmDatasette } from '@/machines/shared/cbm/datasette.ts';
import { TAPE_REF_HZ } from '@/media/tape/tap.ts';

const CLOCK = 985_248;

/** A deck playing a tone, with a motor line the test drives. */
function deck() {
  let motor = true, now = 0;
  const edges: number[] = [];
  const d = new CbmDatasette({
    motor: () => motor,
    cassetteWrite: () => false,
    read: () => { edges.push(now); },
    takePolls: () => 0,
    takeFlagReads: () => 0,
    transportChanged: () => {},
    releaseTurbo: () => {},
    pressedPlay: () => {},
  }, CLOCK);
  d.tape.blocks = [{ kind: 'tone', pulseLen: 1000, count: 100_000 }];
  d.tape.startPlayback();
  d.transportChanged(0);
  return {
    d, edges,
    run(cycles: number): void { for (const end = now + cycles; now < end;) { now += 4; d.step(now); } },
    setMotor(on: boolean): void { motor = on; d.portsChanged(now); },
  };
}

describe('Datasette motor run-on', () => {
  it('does not disturb the tape when the motor is off for 1,200 cycles', () => {
    const plain = deck(), cut = deck();
    plain.run(400_000);
    for (let frame = 0; frame < 20; frame++) {
      cut.run(18_800);
      cut.setMotor(false);
      cut.run(1_200);
      cut.setMotor(true);
    }
    expect(plain.edges.length).toBeGreaterThan(300);
    expect(cut.edges).toEqual(plain.edges);
  });

  it('stops the tape when the motor stays off', () => {
    const t = deck();
    t.run(20_000);
    t.setMotor(false);
    t.run(2 * CLOCK);
    expect(t.d.tape.paused).toBe(true);
    const last = t.edges[t.edges.length - 1];
    expect(last).toBeGreaterThan(20_000);
    expect(last).toBeLessThan(20_000 + CLOCK / 3);
  });

  it('takes the tape up where it stopped when the motor starts again', () => {
    const t = deck();
    t.run(20_000);
    t.setMotor(false);
    t.run(CLOCK);
    const n = t.edges.length;
    t.setMotor(true);
    t.run(20_000);
    expect(t.d.tape.paused).toBe(false);
    // Only the levels of these 20,000 cycles, not the stopped second's too.
    const levels = 20_000 / (1000 * CLOCK / TAPE_REF_HZ);
    expect(Math.abs(t.edges.length - n - levels)).toBeLessThanOrEqual(1);
  });

  it('is still when a state saved with the motor off is loaded', () => {
    const t = deck();
    t.run(20_000);
    t.setMotor(false);
    t.d.resync(20_000);
    expect(t.d.tape.paused).toBe(true);
  });
});
