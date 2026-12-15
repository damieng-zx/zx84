import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { VectrexRomService } from './roms.ts';

/**
 * Vectrex media routing: everything is a cartridge image. `.vec` and `.gam`
 * are the names homebrew and emulator collections use; TOSEC uses `.bin`.
 */
export class VectrexMediaService implements MediaService {
  constructor(private readonly roms: VectrexRomService) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      { ext: '.vec', target: 'cartridge' },
      { ext: '.bin', target: 'cartridge' },
      { ext: '.gam', target: 'cartridge' },
      { ext: '.rom', target: 'cartridge' },
    ];
  }

  async mount(data: Uint8Array, filename: string, _target?: MediaTargetId): Promise<MountResult> {
    if (!/\.(vec|bin|gam|rom)$/i.test(filename)) {
      return { ok: false, message: 'The Vectrex loads cartridge images: .vec, .bin, .gam or .rom' };
    }
    if (data.length === 0 || data.length > 0x10000) {
      return { ok: false, message: `${filename} is ${data.length} bytes; a Vectrex cartridge is 1-64K` };
    }
    this.roms.cartridge.insert(data, filename);
    return { ok: true, target: 'cartridge', message: `Cartridge: ${filename}` };
  }
}
