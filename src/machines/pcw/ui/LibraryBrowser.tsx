import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { downloadLibraryFile } from '@/library/library-source.ts';
import { PCW_IMAGE_EXTENSIONS, pcwSystemDisc, type PcwFile } from '@/library/pcw-library.ts';
import { parseFloppyImage } from '@/media/floppy/hfe.ts';
import { loadFile } from '@/shell/media.ts';
import { activePcw } from './active.ts';

/** The CP/M disc, kept from the first program that needed it. */
let systemDisc: Uint8Array | null = null;

export const PcwLibraryBrowser = createTitleLibrary<PcwFile>({
  library: 'pcw',
  machine: 'PCW',
  media: 'Disc',
  extensions: PCW_IMAGE_EXTENSIONS,
  models: { pcw8256: 'PCW 8256', pcw8512: 'PCW 8512', pcw9256: 'PCW 9256', pcw9512: 'PCW 9512' },
  start: async (image, file, library) => {
    if (file.swap) { await loadFile(image, file.name, 0); return; }
    if (file.start) {
      const disc = pcwSystemDisc(library);
      if (!systemDisc && disc) systemDisc = await downloadLibraryFile(disc, library.sources, PCW_IMAGE_EXTENSIONS);
      const pcw = activePcw();
      if (pcw && systemDisc) pcw.systemDisc = parseFloppyImage(systemDisc);
    }
    // A reset starts the disc, or CP/M and then the disc.
    await loadFile(image, file.name, 0, { autoBoot: true, typed: file.start ? `${file.start}\n` : '' });
  },
});
