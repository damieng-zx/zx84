import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { COLECOVISION_IMAGE_EXTENSIONS, type ColecovisionFile } from '@/library/colecovision-library.ts';
import { loadFile } from '@/shell/media.ts';

export const ColecovisionLibraryBrowser = createTitleLibrary<ColecovisionFile>({
  library: 'colecovision',
  machine: 'ColecoVision',
  media: 'Cartridge',
  extensions: COLECOVISION_IMAGE_EXTENSIONS,
  models: { colecovision: 'NTSC console', 'colecovision-pal': 'PAL console' },
  start: (image, file) => loadFile(image, file.name),
});
