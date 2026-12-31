import { expect, it } from 'vitest';
import { firmwareManifest } from '../../tools/offline/firmware.ts';

it('includes regional and alternate ROMs, mutually exclusive add-ons and boot media', () => {
  const { firmware: urls, optional, models } = firmwareManifest();
  expect(Object.keys(optional).some(url => url.endsWith('/msx/hb-55_firmware.rom'))).toBe(true);
  expect(models['hb-55'].files.map(url => new URL(url).pathname).sort()).toEqual([
    '/roms/msx/hb-55_basic-bios1.rom', '/roms/msx/hb-55_firmware.rom', '/roms/msx/msx1_disk-basic.rom',
  ]);
  expect(models.zx128kplus3.files.some(url => url.endsWith('/plus3-41-0.rom'))).toBe(true);
  expect(models.vic20.files.some(url => url.includes('dos1581'))).toBe(true);
  expect(models.to770.files.map(url => new URL(url).pathname)).toEqual(expect.arrayContaining([
    '/roms/thomson/to770.rom', '/roms/thomson/to7-basic.rom', '/roms/thomson/cd90-640.rom',
  ]));
  const paths = urls.map(url => new URL(url).pathname);
  expect(paths).toEqual(expect.arrayContaining([
    '/roms/sinclair/128-0-es.rom', '/roms/sinclair/plus-d.rom', '/roms/sinclair/trdos.rom',
    '/roms/apple1/aci.rom', '/roms/cpc/parados.rom', '/roms/cpc/plus-system.cpr',
    '/roms/bbc/tube-z80-1.20.rom', '/roms/bbc/tube-65c102-1.20.rom',
    '/roms/atari/altirra-basic.rom', '/roms/atari/basic-rev-c.rom',
    '/roms/c64/dos1581-318045-02.rom', '/roms/einstein/xtaldos.dsk',
    '/library/memotech/disks/Dave07Sys.hfe',
  ]));
  expect(models['ti99-4a'].files.some(url => url.includes('Extended%20Basic%20v110'))).toBe(true);
  expect(urls.some(url => url.endsWith('/dragon64.zip'))).toBe(true);
  expect(urls.some(url => url.includes('#'))).toBe(false);
  expect(new Set(urls).size).toBe(urls.length);
});
