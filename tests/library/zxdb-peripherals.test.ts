/** Which heading a ZXDB hardware entry goes under. The names and genres are rows of
 *  ZXDB's own `entries` and `genretypes` tables. */

import { describe, expect, it } from 'vitest';
import { peripheralGroup } from '@/library/zxdb-peripherals.ts';

describe('peripheralGroup', () => {
  it.each([
    ['Magnum Light Phaser', 'Hardware: Game Controller'],
    ['Defender Light Gun', 'Hardware: Game Controller'],
    ['Gun Stick', 'Hardware: Game Controller'],
    ['Stack Light Rifle', 'Hardware: Add-on'],
  ])('%s is a light gun', (name, genre) => {
    expect(peripheralGroup(name, genre)).toBe('Light gun');
  });

  it.each([
    "DK'Tronics Light Pen", 'CCI Lightpen', 'Datapen', 'Datel Lightwriter', 'Lapiz Optico PIN',
  ])('%s is a light pen, not graphics hardware', (name) => {
    expect(peripheralGroup(name, 'Hardware: Graphics')).toBe('Light pen');
  });

  it('tells speech units from the sound hardware they are filed with', () => {
    for (const name of ['Currah MicroSpeech', 'Cheetah Sweet Talker', 'Fuller Orator', 'Datel Vox Box']) {
      expect(peripheralGroup(name, 'Hardware: Sound/Speech'), name).toBe('Speech');
    }
    for (const name of ['Fuller Box', 'General Sound', "DK'Tronics 3 Channel Sound Synthesiser"]) {
      expect(peripheralGroup(name, 'Hardware: Sound/Speech'), name).toBe('Sound & music');
    }
  });

  it('goes by ZXDB genre otherwise', () => {
    expect(peripheralGroup('Cheetah SpecDrum', 'Hardware: Music')).toBe('Sound & music');
    expect(peripheralGroup('Kempston Mouse', 'Hardware: Mouse')).toBe('Mouse');
    expect(peripheralGroup('Plus D', 'Hardware: Disk')).toBe('Storage');
    expect(peripheralGroup('Prism VTX5000 Modem', 'Hardware: Network')).toBe('Modem & network');
    expect(peripheralGroup('Multiface 1', 'Hardware: Add-on')).toBe('Other');
    expect(peripheralGroup('Something', null)).toBe('Other');
  });

  it('leaves out joysticks and whole computers', () => {
    expect(peripheralGroup('Cambridge Intelligent Joystick', 'Hardware: Joystick')).toBeNull();
    expect(peripheralGroup('ZX Spectrum Next', 'Hardware: Computer')).toBeNull();
  });
});
