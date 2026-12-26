import { Z80 } from './core.ts';
import { SZ, SZP } from './tables.ts';
import { contendN } from './contention.ts';

/**
 * Flags after one step of a block I/O instruction (INI, IND, OUTI, OUTD and
 * their repeating forms).
 *
 * `b` is B after the decrement, `data` the byte moved, and `offset` the
 * register the chip adds to it: C + 1 or C - 1 going in, the stepped L going
 * out. S, Z, Y and X describe B, N is the byte's top bit, H and C are both the
 * carry out of the addition, and P/V is the parity of its low three bits
 * XORed with B.
 */
function blockIoFlags(b: number, data: number, offset: number): number {
  const sum = data + (offset & 0xFF);
  return (SZP[b] & 0xE8) |
         (SZP[(sum & 7) ^ b] & 0x04) |
         (sum > 0xFF ? 0x11 : 0) |
         ((data >> 6) & 0x02);
}

/**
 * Turn those flags into what a program sees when the instruction is about to
 * run again (an interrupt taken between two passes exposes them).
 *
 * Stepping PC back leaves Y and X holding bits 13 and 11 of the instruction's
 * address. H and P/V come out as if B were counted once more: down by one if
 * the addition carried and N is set, up by one if it carried and N is clear,
 * unchanged if it did not carry. H is that count's half carry, and P/V flips
 * when the count's low three bits have odd parity.
 *
 * Reference: "Undocumented Flags", Z80Decoder wiki (David Banks).
 */
function blockIoRepeatFlags(flags: number, b: number, pc: number): number {
  let counted = b;
  if (flags & 0x01) counted += (flags & 0x02) ? -1 : 1;
  const parityFlip = ~SZP[counted & 7] & 0x04;
  return ((flags & ~0x38) ^ parityFlip) | ((b ^ counted) & 0x10) | ((pc >> 8) & 0x28);
}

Z80.prototype.executeED = function (this: Z80): void {
  // Inlined fetch8 (ED M1 read, +3T)
  const op = this.read8(this.pc);
  this.pc = (this.pc + 1) & 0xFFFF;
  this.tStates += 3 + this.m1WaitStates;
  this.tStates += 1;             // +1T (M1 refresh — never contended)
  this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
  this.fetches++;

  const x = (op >> 6) & 3;
  const y = (op >> 3) & 7;
  const z = op & 7;
  const p = (y >> 1) & 3;
  const q = y & 1;

  if (x === 1) {
    switch (z) {
      case 0: {
        // IN r,(C): 12T. Auto: 8T. The IORQ cycle spans T+8..T+11; tick 3T
        // before portIn so the sample lands late in the cycle, matching the
        // IN A,(n) convention that tape edge loaders rely on.
        this.tStates += 3;
        const val = this.portIn(this.bc);
        this.memptr = (this.bc + 1) & 0xFFFF;  // IN r,(C): MEMPTR = BC + 1
        if (y !== 6) {
          this.setReg8(y, val);
        }
        this.f = (this.f & 0x01) | SZP[val];
        this._qReg = this.f;
        this.tStates += 1;
        break;
      }

      case 1:
        // OUT (C),r: 12T. Auto: 8T
        this.portOut(this.bc, y === 6 ? 0 : this.getReg8(y));
        this.memptr = (this.bc + 1) & 0xFFFF;  // OUT (C),r: MEMPTR = BC + 1
        this.tStates += 4;
        break;

      case 2:
        // SBC/ADC HL,rr: 15T. Auto: 8T
        if (q === 0) {
          contendN(this, this.refreshAddress, 7);
          this.hl = this.sbc16(this.hl, this.getReg16(p));
        } else {
          contendN(this, this.refreshAddress, 7);
          this.hl = this.adc16(this.hl, this.getReg16(p));
        }
        break;

      case 3: {
        // ED LD (nn),rr / LD rr,(nn): 20T. Auto: 8T + 6T fetch16 = 14T
        // Inlined fetch16 (two +3T reads)
        const addrLo = this.read8(this.pc);
        this.pc = (this.pc + 1) & 0xFFFF;
        this.tStates += 3;
        const addrHi = this.read8(this.pc);
        this.pc = (this.pc + 1) & 0xFFFF;
        this.tStates += 3;
        const addr = (addrHi << 8) | addrLo;
        this.memptr = (addr + 1) & 0xFFFF;  // LD rp,(addr) / LD (addr),rp: MEMPTR = addr + 1
        if (q === 0) {
          // ED LD (nn),rr: writes@T+14,T+17
          this.write16(addr, this.getReg16(p));
          this.tStates += 3;
        } else {
          // ED LD rr,(nn): reads@T+14,T+17
          this.setReg16(p, this.read16(addr));
          this.tStates += 3;
        }
        break;
      }

      case 4: {
        // NEG: 8T (auto-counted)
        const old = this.a;
        this.a = this.sub8(0, old);
        break;
      }

      case 5:
        // RETI/RETN: 14T, reads@T+8,T+11. Auto: 8T
        this.memptr = this.pc = this.pop16();  // RETI/RETN: MEMPTR = PC = target
        // Restore interrupt state. Turning IFF1 back on holds INT off for one
        // more instruction, exactly as EI does.
        if (this.iff2 && !this.iff1) this.eiDelay = true;
        this.iff1 = this.iff2;
        this.tStates += 3;
        // ED 4D (y = 1) is RETI; every other ED x5/xD is RETN (Zilog Z80 CPU
        // User Manual / Sean Young "Undocumented Z80"). Zilog-family
        // peripherals decode ED 4D on the data bus to unwind the daisy chain.
        if (y === 1 && this.onReti !== null) this.onReti();
        break;

      case 6:
        // IM n: 8T (auto-counted)
        switch (y & 3) {
          case 0: case 1: this.im = 0; break;
          case 2: this.im = 1; break;
          case 3: this.im = 2; break;
        }
        break;

      case 7:
        switch (y) {
          case 0:
            // LD I,A: 9T. Auto: 8T
            this.contend(this.refreshAddress); this.tStates += 1;
            this.i = this.a;
            break;
          case 1:
            // LD R,A: 9T. Auto: 8T
            // All 8 bits of A are copied to R (including bit 7)
            this.contend(this.refreshAddress); this.tStates += 1;
            this.r = this.a;
            break;
          case 2:
            // LD A,I: 9T. Auto: 8T
            this.contend(this.refreshAddress); this.tStates += 1;
            this.a = this.i;
            this.f = (this.f & 0x01) | SZ[this.a] | (this.iff2 ? 0x04 : 0);
            this._qReg = this.f;
            this.ldAirPv = true;
            break;
          case 3:
            // LD A,R: 9T. Auto: 8T
            this.contend(this.refreshAddress); this.tStates += 1;
            this.a = this.r;
            this.f = (this.f & 0x01) | SZ[this.a] | (this.iff2 ? 0x04 : 0);
            this._qReg = this.f;
            this.ldAirPv = true;
            break;
          case 4: {
            // RRD: 18T, read@T+8, write@T+15. Auto: 8T
            const hlVal = this.read8(this.hl);
            this.tStates += 3;  // read cycle
            contendN(this, this.hl, 4);
            const newHL = ((this.a & 0x0F) << 4) | (hlVal >> 4);
            this.a = (this.a & 0xF0) | (hlVal & 0x0F);
            this.f = (this.f & 0x01) | SZP[this.a];
            this._qReg = this.f;
            this.memptr = (this.hl + 1) & 0xFFFF;  // RRD: MEMPTR = HL + 1
            this.write8(this.hl, newHL);
            this.tStates += 3;
            break;
          }
          case 5: {
            // RLD: 18T, read@T+8, write@T+15. Auto: 8T
            const hlVal = this.read8(this.hl);
            this.tStates += 3;  // read cycle
            contendN(this, this.hl, 4);
            const newHL = ((hlVal << 4) | (this.a & 0x0F)) & 0xFF;
            this.a = (this.a & 0xF0) | (hlVal >> 4);
            this.f = (this.f & 0x01) | SZP[this.a];
            this._qReg = this.f;
            this.memptr = (this.hl + 1) & 0xFFFF;  // RLD: MEMPTR = HL + 1
            this.write8(this.hl, newHL);
            this.tStates += 3;
            break;
          }
          default:
            // ED NOP: 8T (auto-counted)
            break;
        }
        break;
    }
  } else if (x === 2 && y >= 4) {
    switch (z) {
      case 0: {
        // LDI/LDD/LDIR/LDDR: read@T+8, write@T+11. Auto: 8T
        const val = this.read8(this.hl);
        this.tStates += 3;  // read cycle
        this.write8(this.de, val);
        this.tStates += 3;  // write cycle
        // 2 internal processing cycles at DE (before inc/dec)
        contendN(this, this.de, 2);

        this.bc = (this.bc - 1) & 0xFFFF;
        const n = (val + this.a) & 0xFF;

        if ((y === 6 || y === 7) && this.bc !== 0) {
          // LDIR/LDDR repeating: 5 more internal cycles at DE
          contendN(this, this.de, 5);
          this.pc = (this.pc - 2) & 0xFFFF;
          this.f = (this.f & 0xC1) | ((this.pc >> 8) & 0x28) | 0x04;
          this.memptr = (this.pc + 1) & 0xFFFF;
        } else {
          // LDI/LDD or LDIR/LDDR final: bits 3,5 from (val + A)
          this.f = (this.f & 0xC1) | (n & 0x08) | ((n << 4) & 0x20);
          if (this.bc !== 0) this.f |= 0x04;
        }
        // Inc/dec HL, DE after all contention (matches real Z80 bus timing)
        if (y & 1) {
          this.hl = (this.hl - 1) & 0xFFFF;
          this.de = (this.de - 1) & 0xFFFF;
        } else {
          this.hl = (this.hl + 1) & 0xFFFF;
          this.de = (this.de + 1) & 0xFFFF;
        }
        this._qReg = this.f;
        break;
      }

      case 1: {
        // CPI/CPD/CPIR/CPDR: read@T+8. Auto: 8T
        const addr = this.hl;
        const val = this.read8(addr);
        this.tStates += 3;  // read cycle
        // 5 internal processing cycles at HL (before inc/dec)
        contendN(this, addr, 5);

        const result = (this.a - val) & 0xFF;
        const h = ((this.a ^ val ^ result) & 0x10);
        const n = result - (h ? 1 : 0);

        if (y === 4 || y === 6) {
          this.hl = (this.hl + 1) & 0xFFFF;
          this.memptr = (this.memptr + 1) & 0xFFFF;  // CPI/CPIR: MEMPTR = MEMPTR + 1
        } else {
          this.hl = (this.hl - 1) & 0xFFFF;
          this.memptr = (this.memptr - 1) & 0xFFFF;  // CPD/CPDR: MEMPTR = MEMPTR - 1
        }

        this.bc = (this.bc - 1) & 0xFFFF;

        this.f = (this.f & 0x01) |
                 (result & 0x80) |
                 (result === 0 ? 0x40 : 0) |
                 h |
                 0x02 |
                 (this.bc !== 0 ? 0x04 : 0) |
                 (n & 0x08) | ((n << 4) & 0x20);
        this._qReg = this.f;

        if ((y === 6 || y === 7) && this.bc !== 0 && result !== 0) {
          // CPIR/CPDR: 5 more internal cycles at the HL just read — the
          // register step is not visible on the address bus until after them.
          contendN(this, addr, 5);
          this.pc = (this.pc - 2) & 0xFFFF;
          // Repeating: Y,X from PCH (same rule as the LDIR/INIR/OTIR repeat paths)
          this.f = (this.f & ~0x28) | ((this.pc >> 8) & 0x28);
          this._qReg = this.f;
          this.memptr = (this.pc + 1) & 0xFFFF;  // CPIR/CPDR repeating: MEMPTR = PC + 1
        }
        break;
      }

      case 2: {
        // INI/IND/INIR/INDR: I/O@T+9, write@T+13. Auto: 8T
        this.contend(this.refreshAddress); this.tStates += 1;  // internal at IR
        const bcBeforeDec = this.bc;
        const addr = this.hl;
        // IORQ cycle T+9..T+12: tick 3T before portIn so the sample lands
        // late in the cycle (IN A,(n) convention).
        this.tStates += 3;
        const val = this.portIn(this.bc);
        this.tStates += 1;
        this.write8(addr, val);
        this.tStates += 3;   // write completion (T+13..15) — must precede the 5 internal cycles
        this.b = (this.b - 1) & 0xFF;

        // INI/IND: MEMPTR = BC_before_decrementing_B ± 1
        if (y === 4 || y === 6) {
          this.memptr = (bcBeforeDec + 1) & 0xFFFF;  // INI/INIR
        } else {
          this.memptr = (bcBeforeDec - 1) & 0xFFFF;  // IND/INDR
        }

        this.f = blockIoFlags(this.b, val, (y === 4 || y === 6) ? this.c + 1 : this.c - 1);

        if (y === 4 || y === 6) {
          this.hl = (this.hl + 1) & 0xFFFF;
        } else {
          this.hl = (this.hl - 1) & 0xFFFF;
        }

        if ((y === 6 || y === 7) && this.b !== 0) {
          // INIR/INDR repeating
          this.pc = (this.pc - 2) & 0xFFFF;
          this.f = blockIoRepeatFlags(this.f, this.b, this.pc);
          this.memptr = (this.pc + 1) & 0xFFFF;  // During repeat: MEMPTR = PC + 1
          // 5 internal cycles at the HL just written (not the stepped value):
          // T+16..20, INIR/INDR 21T total
          contendN(this, addr, 5);
        }
        this._qReg = this.f;
        break;
      }

      case 3: {
        // OUTI/OUTD/OTIR/OTDR: read@T+9, I/O@T+12. Auto: 8T
        this.contend(this.refreshAddress); this.tStates += 1;  // internal at IR
        const val = this.read8(this.hl);
        this.tStates += 3;  // read cycle

        // HL steps before the I/O cycle: the flags below use the stepped L
        if (y === 4 || y === 6) {
          this.hl = (this.hl + 1) & 0xFFFF;  // OUTI/OTIR
        } else {
          this.hl = (this.hl - 1) & 0xFFFF;  // OUTD/OTDR
        }

        this.b = (this.b - 1) & 0xFF;
        this.portOut(this.bc, val);
        this.tStates += 4;  // I/O cycle

        // OUTI/OUTD: MEMPTR = BC_after_decrementing_B ± 1
        if (y === 4 || y === 6) {
          this.memptr = (this.bc + 1) & 0xFFFF;  // OUTI/OTIR
        } else {
          this.memptr = (this.bc - 1) & 0xFFFF;  // OUTD/OTDR
        }

        this.f = blockIoFlags(this.b, val, this.l);

        if ((y === 6 || y === 7) && this.b !== 0) {
          // OTIR/OTDR repeating
          this.pc = (this.pc - 2) & 0xFFFF;
          this.f = blockIoRepeatFlags(this.f, this.b, this.pc);
          this.memptr = (this.pc + 1) & 0xFFFF;  // During repeat: MEMPTR = PC + 1
          // 5 internal cycles at BC (after B decrement): OTIR/OTDR 21T total
          contendN(this, this.bc, 5);
        }
        this._qReg = this.f;
        break;
      }

      default:
        // ED block default: 8T (auto-counted)
        break;
    }
  } else if (op === 0x00 && this.trapHandler) {
    // ED 00: trap instruction — calls handler with address of the ED byte
    this.trapHandler((this.pc - 2) & 0xFFFF);
    // 8T (auto-counted)
  } else {
    // ED NOP: 8T (auto-counted)
  }
};

declare module './core.ts' {
  interface Z80 {
    executeED(): void;
  }
}
