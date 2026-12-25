/**
 * Multiface Two (Romantic Robot) — Amstrad CPC freeze/toolkit cartridge.
 *
 * 8KB ROM + 8KB RAM, held in one persistent 16KB buffer overlaid into slot 0
 * when paged in:  ROM 0x0000-0x1FFF (NMI vector 0x0066), RAM 0x2000-0x3FFF.
 *
 * Paging is OUT-triggered (the CPC MF2 is write-decoded, unlike the Spectrum
 * Multiface which is IN-triggered):
 *   OUT &FEE8 → page in,  OUT &FEEA → page out   (data ignored; bit 0 don't-care,
 *   bit 1 selects in/out, the rest decode the &FEE8 base).
 *
 * The red STOP button pages the cartridge in and fires an NMI into the toolkit
 * at 0x0066.
 *
 * I/O snooping (recordOut): the Gate Array, CRTC, upper-ROM-select and PPI
 * control registers are WRITE-ONLY, so the MF2 cannot read the machine state
 * back when you stop a program. Instead it copies every OUT to them into fixed
 * bytes of its RAM, and the toolkit's "Return" reprograms the chips from that
 * shadow. The bytes are listed at `SHADOW`.
 */

import type { Z80 } from '@/cores/z80.ts';
import type { CpcMemory } from '@/machines/cpc/cpc-memory.ts';
import { cpcMemCycleStart } from '@/machines/cpc/wait-states.ts';

const ROM_SIZE = 8192;

/**
 * Where each register's last written byte is kept, as CPU addresses with the
 * cartridge paged in. The byte is stored just as it was written.
 *
 * The addresses follow from the board (schematic and PAL equations of IC4 and
 * IC5, J. Leandro, on CPCWiki "Multiface II"): the RAM takes A8-A12 from the
 * port address, bits 4 and 5 from data bits 6 and 7 of a Gate Array command,
 * and the low bits from a latch holding the pen or CRTC register last selected.
 * Lines nobody drives are pulled high. The toolkit ROM reads the same bytes
 * when it opens (0x0154-0x0246).
 */
const SHADOW = {
  /** Gate Array pen select (%00xxxxxx). */
  penSelect: 0x3FCF,
  /** Gate Array colours (%01xxxxxx), one byte per pen 0-15. */
  penColours: 0x3F90,
  /**
   * The border's colour. The board leaves the low four address bits undefined
   * here, so the toolkit searches 0x3FDF down to 0x3FD0 for a byte of the form
   * %010xxxxx. Any of the 16 will do; 0x3FDF is the one CPCWiki reports.
   */
  borderColour: 0x3FDF,
  /** Gate Array screen mode and ROM enables (%10xxxxxx). */
  modeAndRoms: 0x3FEF,
  /** RAM configuration (%11xxxxxx). */
  ramConfig: 0x3FFF,
  /** CRTC register select. */
  crtcSelect: 0x3CFF,
  /** CRTC register values, one byte per register 0-15. */
  crtcValues: 0x3DB0,
  /**
   * Upper ROM number, kept where the toolkit reads it: on Return it sends this
   * byte to &DFxx (0x0BCD). The board does not record &DFxx, whose A13 = 0
   * leaves the RAM unselected, so a real Multiface does not send the program's
   * number. It is recorded here so that the program gets its ROM back.
   */
  upperRom: 0x3AAC,
  /** 8255 control port. */
  ppiControl: 0x37FF,
} as const;

/** CRTC registers that have a byte in the shadow. */
const CRTC_SHADOWED = 16;

/** Live chip state used to seed the I/O shadow when the cartridge is enabled
 *  mid-session (see {@link CpcMultiface.seedShadow}). */
export interface CpcShadowState {
  /** Gate-Array colours: 16 pens (0–15) + border (16), hardware colour 0–31. */
  pens: ArrayLike<number>;
  /** Currently selected pen (0–15, or 16 for the border). */
  selectedPen: number;
  /** Screen mode 0–3. */
  mode: number;
  lowerRomEnabled: boolean;
  upperRomEnabled: boolean;
  /** RAM configuration: low 3 bits of the %11xxxxxx command. */
  ramConfig: number;
  /** 64KB expansion block (bits 5–3 of the RAM command). */
  ram64kBlock: number;
  /** OUT &DFxx upper-ROM number. */
  selectedUpperRom: number;
  /** The 18 CRTC registers. */
  crtcRegs: ArrayLike<number>;
  /** Currently selected CRTC register. */
  crtcSelected: number;
  /** 8255 PPI control register. */
  ppiControl: number;
}

export class CpcMultiface {
  enabled = false;
  pagedIn = false;
  romLoaded = false;

  /** Pristine 8KB ROM image, re-laid into the buffer's ROM half on each page-in. */
  private readonly romImage = new Uint8Array(ROM_SIZE);
  /** Live 16KB buffer mapped into slot 0 when paged in: [ROM 8KB | RAM 8KB].
   *  The RAM half (0x2000-0x3FFF) is persistent — it holds both the toolkit's
   *  scratch RAM and the recorded I/O shadow. */
  private readonly buf = new Uint8Array(16384);

  /** Shadow byte that the next Gate Array colour belongs to. */
  private colourAddr: number = SHADOW.penColours;
  /** CRTC register that the next CRTC data byte belongs to (0-31). */
  private crtcRegister = 0;

  reset(): void {
    this.pagedIn = false;
    this.colourAddr = SHADOW.penColours;
    this.crtcRegister = 0;
    this.buf.fill(0, 0x2000); // clear the RAM/shadow half; keep the ROM half
  }

  loadROM(data: Uint8Array): void {
    this.romImage.set(data.subarray(0, ROM_SIZE));
    this.buf.set(this.romImage, 0);
    this.romLoaded = true;
  }

  /** Overlay MF2 ROM+RAM into slot 0. */
  pageIn(memory: CpcMemory): void {
    if (this.pagedIn) return;
    this.buf.set(this.romImage, 0); // refresh ROM half (undo any stray writes)
    memory.setSlot0Overlay(this.buf);
    this.pagedIn = true;
  }

  /** Remove the overlay. The buffer (incl. RAM writes) persists. */
  pageOut(memory: CpcMemory): void {
    if (!this.pagedIn) return;
    memory.clearSlot0Overlay();
    this.pagedIn = false;
  }

  /** Press the red STOP button: page in, then NMI into the toolkit at 0x0066. */
  pressButton(memory: CpcMemory, cpu: Z80): void {
    if (!this.enabled || !this.romLoaded) return;
    this.pageIn(memory);
    // The NMI acknowledge is an opcode-fetch (MREQ) cycle, so the Gate
    // Array's /WAIT lines it up with the 1µs grid like any M1.
    cpu.tStates = cpcMemCycleStart(cpu.tStates);
    cpu.nmi();
  }

  /**
   * Decode an OUT port. &FEE8 = page in, &FEEA = page out; bit 0 is don't-care,
   * bit 1 selects in(0)/out(1), the upper bits must match the &FEE8 base.
   */
  matchPortOut(port: number): 'in' | 'out' | null {
    if ((port & 0xFFFC) !== 0xFEE8) return null;
    return (port & 0x02) ? 'out' : 'in';
  }

  /**
   * Snoop an OUT, recording write-only chip registers into the RAM shadow so the
   * toolkit's "Return" can reconstruct the machine state.
   *
   * Ports are decoded by the address lines the CPC's own chips look at (CPCWiki,
   * "Default I/O Port Summary"), so the shadow follows what the chips received;
   * one OUT can reach several of them. The board itself only recognises the
   * usual high bytes &7F, &BC, &BD and &F7.
   *
   * Recording goes on while the cartridge is paged in: the board's PALs do not
   * look at the paging state. The toolkit copies the shadow elsewhere before its
   * first OUT, and its OUTs on Return put the program's values back. It relies
   * on that for the border, whose bytes it clears when it opens.
   */
  recordOut(port: number, val: number): void {
    // Gate Array and RAM configuration: A15 = 0, A14 = 1.
    if ((port & 0xC000) === 0x4000) this.recordGateArray(val);
    // CRTC: A14 = 0, with A9-A8 = 00 for select and 01 for data.
    if ((port & 0x4300) === 0x0000) {
      this.buf[SHADOW.crtcSelect] = val;
      this.crtcRegister = val & 0x1F;
    } else if ((port & 0x4300) === 0x0100) {
      // Registers 16 up are not settings and have no byte in the shadow.
      if (this.crtcRegister < CRTC_SHADOWED) this.buf[SHADOW.crtcValues + this.crtcRegister] = val;
    }
    // Upper ROM number: A13 = 0. Only the program's: the board does not keep
    // this one (see `SHADOW`), so the toolkit takes no copy of it.
    if ((port & 0x2000) === 0 && !this.pagedIn) this.buf[SHADOW.upperRom] = val;
    // 8255: A11 = 0, with A9-A8 = 11 for the control port.
    if ((port & 0x0B00) === 0x0300) this.buf[SHADOW.ppiControl] = val;
  }

  /** Record a Gate Array command byte; its top two bits name the register. */
  private recordGateArray(val: number): void {
    switch (val & 0xC0) {
      case 0x00:
        this.buf[SHADOW.penSelect] = val;
        // Bit 4 selects the border, whatever bits 3-0 say.
        this.colourAddr = (val & 0x10) !== 0 ? SHADOW.borderColour : SHADOW.penColours + (val & 0x0F);
        break;
      case 0x40:
        this.buf[this.colourAddr] = val;
        break;
      case 0x80:
        this.buf[SHADOW.modeAndRoms] = val;
        break;
      case 0xC0:
        this.buf[SHADOW.ramConfig] = val;
        break;
    }
  }

  /**
   * Seed the I/O shadow from the live chip state.
   *
   * The PAL only captures OUTs while the cartridge is fitted, so enabling the
   * MF2 mid-session leaves the shadow blank — it never saw the boot-time writes
   * that set the current mode, palette, RAM config, CRTC and ROM paging, so
   * Return would restore garbage and crash. This reconstructs those captures by
   * replaying the equivalent OUTs through {@link recordOut}, so the shadow ends
   * up holding exactly the bytes a from-boot capture would, letting STOP→Return
   * restore the running program without a reboot. No effect while paged in.
   */
  seedShadow(s: CpcShadowState): void {
    if (this.pagedIn) return;
    // Gate-Array palette: select each pen, then write its colour (FN_PEN=00,
    // FN_COLOUR=01 in val bits 7-6; both on the &7Fxx port).
    for (let pen = 0; pen < 16; pen++) {
      this.recordOut(0x7F00, pen);
      this.recordOut(0x7F00, 0x40 | (s.pens[pen] & 0x1F));
    }
    this.recordOut(0x7F00, 0x10);                       // border pen
    this.recordOut(0x7F00, 0x40 | (s.pens[16] & 0x1F));
    // Leave the firmware's selected pen current (its FN_PEN byte).
    this.recordOut(0x7F00, s.selectedPen >= 16 ? 0x10 : (s.selectedPen & 0x0F));
    // RMR: screen mode + ROM enables (a set bit = that ROM disabled).
    this.recordOut(0x7F00,
      0x80 | (s.mode & 0x03) | (s.lowerRomEnabled ? 0 : 0x04) | (s.upperRomEnabled ? 0 : 0x08));
    // RAM configuration (FN_RAM=11).
    this.recordOut(0x7FC0, 0xC0 | ((s.ram64kBlock & 0x07) << 3) | (s.ramConfig & 0x07));
    // CRTC: each register's value, then restore the selected register.
    for (let reg = 0; reg < 18; reg++) {
      this.recordOut(0xBC00, reg);
      this.recordOut(0xBD00, s.crtcRegs[reg] & 0xFF);
    }
    this.recordOut(0xBC00, s.crtcSelected & 0xFF);
    // Upper-ROM select + PPI control.
    this.recordOut(0xDF00, s.selectedUpperRom & 0xFF);
    this.recordOut(0xF700, s.ppiControl & 0xFF);
  }
}
