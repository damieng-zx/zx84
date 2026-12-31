import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { EINSTEIN_IMAGE_EXTENSIONS, type EinsteinFile } from '@/library/einstein-library.ts';
import { loadFile } from '@/shell/media.ts';

export const EinsteinLibraryBrowser = createTitleLibrary<EinsteinFile>({
  library: 'einstein',
  machine: 'Einstein',
  media: 'Disk',
  extensions: EINSTEIN_IMAGE_EXTENSIONS,
  models: { 'einstein-tc01': 'Einstein TC-01', 'einstein-256': 'Einstein 256' },
  // A reset boots the disk; most need nothing typed after that.
  start: (image, file) => loadFile(image, file.name, 0, { autoBoot: true, typed: file.start ? `${file.start}\n` : '' }),
});
