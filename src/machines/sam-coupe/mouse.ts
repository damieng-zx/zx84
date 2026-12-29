import type { MouseInput, MouseSink } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

// SAMCo serial mouse on RDMSEL. Only reads of FFFE clock the interface.
// The interface spec gives about 30 µs at 6 MHz. Exact expiry is provisional.
const TIMEOUT = 180;
const MASK = 0xfff;

export class SamMouse implements MouseInput, MouseSink {
  connected = false;
  sampled = false;
  private x = 0;
  private y = 0;
  private buttons = 7;
  private phase = 0;
  private deadline = 0;
  private packet = 0;

  reset(): void {
    this.x = this.y = this.phase = this.deadline = this.packet = 0;
    this.sampled = false;
    this.releaseButtons();
  }

  releaseButtons(): void { this.buttons = 7; }

  setMode(mode: string | null): void {
    this.connected = mode === 'samco';
    if (!this.connected) this.reset();
  }

  motion(dx: number, dy: number, mode: string | null = 'samco'): void {
    if (mode !== 'samco') return;
    this.connected = true;
    // Positive Y in the SAMCo BASIC driver draws upwards.
    this.x = (this.x + Math.trunc(dx)) & MASK;
    this.y = (this.y - Math.trunc(dy)) & MASK;
  }

  button(index: number, down: boolean, mode: string | null = 'samco'): void {
    if (mode !== 'samco' || index < 0 || index > 2) return;
    this.connected = true;
    if (down) this.buttons &= ~(1 << index);
    else this.buttons |= 1 << index;
  }

  wheel(): void { /* No wheel on the original SAMCo interface. */ }

  read(now: number): number {
    if (!this.phase || now >= this.deadline) {
      // An ordinary ROM keyboard scan can stop here. Never consume motion
      // on this strobe or when a partial packet times out.
      this.packet = (this.buttons << 24) | (this.y << 12) | this.x;
      this.phase = 1;
      this.deadline = now + TIMEOUT;
      return 15;
    }
    this.deadline = now + TIMEOUT;
    const phase = this.phase++;
    if (phase === 1) return 15;
    this.sampled = true;
    if (phase === 9) {
      this.phase = 0;
      return 15;
    }
    // The official driver stops after X low. Retire only the motion that
    // was latched, leaving deltas received during the transfer for next time.
    if (phase === 8) {
      this.x = (this.x - (this.packet & MASK)) & MASK;
      this.y = (this.y - ((this.packet >>> 12) & MASK)) & MASK;
    }
    if (phase === 2) return 8 | (this.packet >>> 24);
    return (this.packet >>> ((8 - phase) * 4)) & 15;
  }

  // Save the guest-visible packet and time left, never a live host hold.
  saveState(w: StateWriter, now: number): void {
    if (!this.connected) return;
    const remaining = this.phase ? Math.max(0, this.deadline - now) : 0;
    w.section('MOUS', () => {
      w.u16(this.x);
      w.u16(this.y);
      w.u8(remaining ? this.phase : 0);
      w.u8(remaining);
      w.u32(remaining ? this.packet : 0);
    });
  }

  loadState(r: StateReader, now: number): void {
    this.x = r.u16();
    this.y = r.u16();
    this.phase = r.u8();
    const remaining = r.u8();
    this.packet = r.u32();
    if (this.x > MASK || this.y > MASK || this.phase > 9 || remaining > TIMEOUT ||
        !!remaining !== !!this.phase || this.packet > 0x7ffffff || (!this.phase && this.packet)) {
      throw new Error('Invalid SAM mouse state');
    }
    this.connected = true;
    this.deadline = now + remaining;
  }
}
