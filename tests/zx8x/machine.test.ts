import { describe, expect, it, vi } from 'vitest';
import { entryForModel } from '@/machines/registry.ts';
import { Zx8xMachine } from '@/machines/zx8x/zx8x-machine.ts';

describe('ZX80/ZX81 machine family', () => {
  it('registers both models with their native ROM sizes and software library', () => {
    const zx80 = entryForModel('zx80');
    const zx81 = entryForModel('zx81');
    expect(zx80.kind).toBe('zx8x');
    expect(zx81).toBe(zx80);
    expect(zx80.romSources('zx80')).toEqual([
      'sinclair/zx80.rom',
    ]);
    expect(zx80.romSources('zx81')).toEqual([
      'sinclair/zx81-v2.rom',
    ]);
    expect(zx81.descriptor('zx81').ui.library).toBe(true);
  });

  it('routes only native program-image extensions', () => {
    const zx80 = new Zx8xMachine('zx80');
    const zx81 = new Zx8xMachine('zx81');
    const programs = (m: Zx8xMachine) => m.services.media.accepts()
      .filter(value => value.target === 'tape' && ![".tzx", ".wav"].includes(value.ext)).map(value => value.ext);
    expect(programs(zx80)).toEqual(['.o', '.80']);
    expect(programs(zx81)).toEqual(['.p', '.81', '.p81']);
  });

  it('requires 16KB RAM for a program larger than internal RAM', async () => {
    const machine = new Zx8xMachine('zx81');
    const load = vi.spyOn(machine, 'loadProgram').mockImplementation(() => {});
    const tooLarge = await machine.services.media.mount(new Uint8Array(0x500), 'large.p');
    expect(tooLarge.ok).toBe(false);
    expect(tooLarge.message).toContain('needs 16KB RAM');
    expect(load).not.toHaveBeenCalled();

    machine.memory.set16kExpansion(true);
    const loaded = await machine.services.media.mount(new Uint8Array([1, 2, 3]), 'game.p');
    expect(loaded.ok).toBe(true);
    expect(load).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]), 0x4009);
  });

  it('applies the shared 16KB RAM setting', () => {
    const machine = new Zx8xMachine('zx80');
    machine.applySettings({ get: (_key, fallback) => (true as typeof fallback) });
    expect(machine.memory.has16kExpansion).toBe(true);
    expect(machine.memory.ramSize).toBe(0x4000);
  });

  it('maps the two ZX81 hi-res RAM devices and keeps them exclusive', () => {
    const machine = new Zx8xMachine('zx81');
    machine.loadROM(new Uint8Array(0x2000).fill(0x55));

    machine.memory.writeByte(0x3000, 0xa5);
    expect(machine.memory.readByte(0x3000)).toBe(0x55);

    machine.memory.setUdgRam(true);
    machine.memory.writeByte(0x3000, 0xa5);
    machine.memory.writeByte(0x2000, 0x3c);
    expect(machine.memory.readByte(0x3000)).toBe(0xa5);
    expect(machine.memory.readByte(0x2000)).toBe(0x55);
    expect(machine.memory.readByte(0xb000)).toBe(0xa5); // A15-high echo

    machine.memory.setWrxRam(true);
    machine.memory.writeByte(0x2000, 0x3c);
    expect(machine.memory.hasUdgRam).toBe(false);
    expect(machine.memory.hasWrxRam).toBe(true);
    expect(machine.memory.readByte(0x2000)).toBe(0x3c);
    expect(machine.memory.readByte(0x3000)).toBe(0xa5);
  });

  it('applies mutually exclusive ZX81 hi-res settings with board priority', () => {
    const machine = new Zx8xMachine('zx81');
    machine.applySettings({
      get: (key, fallback) => (
        key.startsWith('zx81-') ? true : fallback
      ) as typeof fallback,
    });

    expect(machine.memory.hasUdgRam).toBe(false);
    expect(machine.memory.hasWrxRam).toBe(false);
    expect(machine.memory.hasQuickSilvaHrg).toBe(true);
  });

  it('requests the correct expansion ROM for firmware-based HRG boards', () => {
    const machine = new Zx8xMachine('zx81');
    const requests = machine.prepare({
      get: (key, fallback) => (key === 'zx81-memotech-hrg' ? true : fallback) as typeof fallback,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].cacheKey).toBe('zx81-memotech-hrg-rom');
    expect(requests[0].source).toContain('memotechhrg.rom');
  });

  it('switches QuickSilva video on reads and off on writes to its control window', () => {
    const machine = new Zx8xMachine('zx81');
    machine.memory.setQuickSilvaHrg(true);
    machine.memory.writeByte(0xa000, 0x80);
    machine.cpu.read8(0x2000);
    (machine as unknown as { renderCurrentVideo(): void }).renderCurrentVideo();
    expect(machine.screenExportBytes()[0]).toBe(0x80);
    machine.cpu.write8(0x2000, 0);
    (machine as unknown as { renderCurrentVideo(): void }).renderCurrentVideo();
    expect(machine.screenExportBytes()[0]).toBe(0);
  });

  it('renders the Memotech 248-pixel display selected through port $025F', () => {
    const machine = new Zx8xMachine('zx81');
    machine.memory.set16kExpansion(true);
    machine.memory.setMemotechHrg(true);
    machine.cpu.i = 0x1f;
    machine.memory.writeByte(0x407b, 0x00);
    machine.memory.writeByte(0x407c, 0x41);
    machine.memory.writeByte(0x4102, 0xff);
    machine.cpu.portInHandler!(0x025f);
    (machine as unknown as { renderCurrentVideo(): void }).renderCurrentVideo();
    expect(machine.screenExportBytes()[0]).toBe(0x0f);
    expect(machine.screenExportBytes()[1]).toBe(0xf0);
  });

  it('uses bit 7 as the upper character-bank selector in UDG-128 mode', () => {
    const machine = new Zx8xMachine('zx81');
    machine.memory.set16kExpansion(true);
    machine.memory.setUdg128Ram(true);
    machine.cpu.i = 0x30;
    machine.memory.writeByte(0x400c, 0x00);
    machine.memory.writeByte(0x400d, 0x41);
    machine.memory.writeByte(0x403b, 0x80);
    machine.memory.writeByte(0x4100, 0x76);
    machine.memory.writeByte(0x4101, 0x80);
    machine.memory.writeByte(0x4102, 0x76);
    machine.memory.writeByte(0x3200, 0x80);
    (machine as unknown as { renderCurrentVideo(): void }).renderCurrentVideo();
    expect(machine.screenExportBytes()[0]).toBe(0x80);
  });

  it('leaves a mounted ZX81 program where the ROM\'s LOAD ends, for each RAM size', () => {
    for (const [model, pack, ramTop] of [
      ['zx81', false, 0x4400], ['zx81', true, 0x8000], ['ts1000', false, 0x4800], ['ts1500', false, 0x8000],
    ] as const) {
      const machine = new Zx8xMachine(model);
      if (pack) machine.memory.set16kExpansion(true);
      machine.loadProgram(new Uint8Array([0x00, 0x5a]), 0x4009);
      const word = (addr: number): number => machine.memory.readByte(addr) | (machine.memory.readByte(addr + 1) << 8);
      const { cpu } = machine;
      expect(word(0x4009)).toBe(0x5a00);
      // The ROM's start-up ($03E5-$03FC): I the character set page, IM 1, IY the
      // system variables; the end test's exit is SLOW/FAST at $0207.
      expect([cpu.pc, cpu.i, cpu.im, cpu.iy, cpu.iff1]).toEqual([0x0207, 0x1e, 1, 0x4000, false]);
      // $3E at RAMTOP-1 ends the GOSUB stack; below it the command line's return
      // address, $0676 (after CALL $0CC1 at $0673), which ERR_SP points at.
      expect(machine.memory.readByte(ramTop - 1)).toBe(0x3e);
      expect([cpu.sp, word(cpu.sp)]).toEqual([ramTop - 4, 0x0676]);
      expect([word(0x4002), word(0x4004)]).toEqual([ramTop - 4, ramTop]);   // ERR_SP, RAMTOP
      // ERR_NR $FF ($0CC7), FLAGS $80 ($0667), PPC -2 ($063E-$0640), MODE 0.
      expect([machine.memory.readByte(0x4000), machine.memory.readByte(0x4001)]).toEqual([0xff, 0x80]);
      expect([word(0x4007), machine.memory.readByte(0x4006)]).toEqual([0xfffe, 0]);
    }
  });

  it('leaves a mounted ZX80 program where the ROM\'s LOAD ends, for each RAM size', () => {
    for (const [pack, ramTop] of [[false, 0x4400], [true, 0x8000]] as const) {
      const machine = new Zx8xMachine('zx80');
      if (pack) machine.memory.set16kExpansion(true);
      machine.loadProgram(new Uint8Array([0x12, 0x34, 0x56]), 0x4000);
      const { cpu } = machine;
      // The system variables are the image's own, from $4000.
      expect(Array.from(machine.memory.readBlock(0x4000, 3))).toEqual([0x12, 0x34, 0x56]);
      // Start-up ($026B-$0273): one word pushed, its high byte the $3F RETURN
      // looks for; I, IM 1, IY. LOAD ends in the editor at $0283.
      expect([cpu.pc, cpu.i, cpu.im, cpu.iy, cpu.iff1]).toEqual([0x0283, 0x0e, 1, 0x4000, false]);
      expect([cpu.sp, machine.memory.readByte(ramTop - 1)]).toEqual([ramTop - 2, 0x3f]);
    }
  });

  it('turns the hi-res boards\' pictures off on reset', () => {
    const machine = new Zx8xMachine('zx81');
    machine.memory.setQuickSilvaHrg(true);
    machine.cpu.read8(0x2000);                       // picture on
    machine.reset();
    machine.memory.writeByte(0xa000, 0x80);
    (machine as unknown as { renderCurrentVideo(): void }).renderCurrentVideo();
    expect(machine.screenExportBytes()[0]).toBe(0);
  });
});
