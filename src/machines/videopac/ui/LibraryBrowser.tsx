import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { VIDEOPAC_IMAGE_EXTENSIONS, type VideopacFile } from '@/library/videopac-library.ts';
import { loadFile } from '@/shell/media.ts';

export const VideopacLibraryBrowser = createTitleLibrary<VideopacFile>({
  library: 'videopac',
  machine: 'Videopac',
  media: 'Cartridge',
  extensions: VIDEOPAC_IMAGE_EXTENSIONS,
  models: { g7000: 'Videopac G7000', odyssey2: 'Odyssey²', g7400: 'Videopac+ G7400' },
  versions: true,
  start: (image, file) => loadFile(image, file.name),
});
