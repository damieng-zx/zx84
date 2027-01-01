import { createTitleLibrary } from '@/ui/components/TitleLibrary.tsx';
import { ATOM_IMAGE_EXTENSIONS, atomFileRam, type AtomFile } from '@/library/atom-library.ts';
import { downloadLibraryFile } from '@/library/library-source.ts';
import { joinUef } from '@/media/tape/uef.ts';
import { autoBootLoad, switchModel } from '@/shell/lifecycle.ts';
import { loadFile } from '@/shell/media.ts';
import { currentModel } from '@/state/machine-state.ts';
import { atomRam, persistSetting, setAtomRam } from '@/store/settings.ts';
import { parseAtomRam } from '../options.ts';

/** Most programs want more than the 2K a standard Atom has, and a few more than
 *  12K. Fit what is missing. */
async function fitRam(kb: 12 | 40): Promise<void> {
  if (parseAtomRam(atomRam()) >= kb) return;
  setAtomRam(`${kb}k`);
  persistSetting('atom-ram', `${kb}k`);
  await switchModel(currentModel());
}

export const AtomLibraryBrowser = createTitleLibrary<AtomFile>({
  library: 'atom',
  machine: 'Atom',
  media: 'Tape',
  extensions: ATOM_IMAGE_EXTENSIONS,
  models: { atom: 'Acorn Atom' },
  start: async (image, file, library) => {
    const parts = await Promise.all((file.parts ?? []).map(part => downloadLibraryFile(part, library.sources, ATOM_IMAGE_EXTENSIONS)));
    await fitRam(atomFileRam(library, file));
    await loadFile(parts.length ? await joinUef([image, ...parts]) : image, file.name);
    autoBootLoad('menu', file.start);
  },
});
