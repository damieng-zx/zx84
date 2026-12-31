/**
 * machine-images.ts — capture every machine's boot screen for its docs sheet.
 *
 *   pnpm exec tsx tools/machine-images.ts screen [model|sheet...]
 *   pnpm exec tsx tools/machine-images.ts keyboard [model|sheet...]
 *
 * Screens come from the machine's own frame buffer, exactly as the video
 * hardware drew it — the same picture the MCP `screenshot` tool writes, so no
 * browser is needed. Keyboards are the on-screen faces the browser renders and
 * are captured headless through tools/cdp.ts, which needs the dev server
 * (`pnpm exec vite --port 5199`) and a Chromium-family browser.
 *
 * Pictures land in docs/images/machines/; tools/add-machine-images.ts then
 * puts them into the sheets.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initMachine, state } from '../mcp/state.ts';
import { encodePNG } from '../mcp/png.ts';

const OUT = path.join(import.meta.dirname, '..', 'docs', 'images', 'machines');

export interface Shot {
  /** Machine sheet the image belongs to (docs/machines/<sheet>.md). */
  readonly sheet: string;
  /** Model id to boot. */
  readonly model: string;
  readonly label: string;
  /** Frames to settle on before the capture. */
  readonly frames?: number;
  /** Its screen shows software from a disk, so it is not captured here. */
  readonly byHand?: boolean;
  /** A cartridge to fit first, on a console that shows nothing without one. */
  readonly cartridge?: Uint8Array;
}

/**
 * The least a Videopac cartridge can hold: the vectors at $400. The BIOS jumps to
 * the first at power-on, and this one goes to its SELECT GAME routine. The others
 * go to the BIOS's own handlers, and a chosen game waits for ever.
 */
function videopacSelectGame(): Uint8Array {
  const image = new Uint8Array(0x800);
  image.set([
    0x44, 0xC3, // $400 power-on: JMP $2C3, SELECT GAME
    0x04, 0x09, // $402 external interrupt: JMP $009
    0x04, 0x44, // $404 timer: JMP $044
    0x24, 0x76, // $406 vertical blanking: JMP $176
    0x84, 0x08, // $408 a game was chosen: JMP $408
    0x04, 0x4A, // $40A the end of vertical blanking: JMP $04A
  ]);
  return image;
}

export const SHOTS: readonly Shot[] = [
  { sheet: 'zx-spectrum', model: 'zx48k', label: 'ZX Spectrum 48K' },
  { sheet: 'sinclair-clones', model: 'pentagon128', label: 'Pentagon 128' },
  { sheet: 'zx80-zx81', model: 'zx81', label: 'Sinclair ZX81' },
  { sheet: 'timex-computer-2048', model: 'tc2048', label: 'Timex Computer 2048' },
  { sheet: 'timex-sinclair-2068', model: 'ts2068', label: 'Timex Sinclair 2068' },
  { sheet: 'amstrad-cpc', model: 'cpc6128', label: 'Amstrad CPC 6128' },
  { sheet: 'amstrad-pcw', model: 'pcw8256', label: 'Amstrad PCW 8256' },
  { sheet: 'tatung-einstein', model: 'einstein-tc01', label: 'Tatung Einstein TC-01' },
  { sheet: 'msx', model: 'hx-10', label: 'Toshiba HX-10' },
  { sheet: 'memotech-mtx', model: 'mtx512', label: 'Memotech MTX512' },
  { sheet: 'camputers-lynx', model: 'lynx48', label: 'Camputers Lynx 48K' },
  { sheet: 'sam-coupe', model: 'sam-coupe', label: 'SAM Coupé', frames: 200 },
  { sheet: 'jupiter-ace', model: 'jupiter-ace', label: 'Jupiter Ace' },
  { sheet: 'dragon', model: 'dragon32', label: 'Dragon 32' },
  { sheet: 'enterprise', model: 'ep128', label: 'Enterprise 128', frames: 800 },
  { sheet: 'acorn-system', model: 'acorn-system5', label: 'Acorn System 5' },
  { sheet: 'acorn-atom', model: 'atom', label: 'Acorn Atom' },
  { sheet: 'bbc-micro', model: 'bbc-b', label: 'BBC Micro Model B' },
  { sheet: 'acorn-electron', model: 'electron', label: 'Acorn Electron' },
  { sheet: 'apple-i', model: 'apple1', label: 'Apple I' },
  { sheet: 'apple-ii', model: 'apple2e', label: 'Apple //e' },
  { sheet: 'apple-iii', model: 'apple3', label: 'Apple III', byHand: true },
  { sheet: 'atari-8bit', model: 'atari800xl', label: 'Atari 800XL' },
  { sheet: 'commodore-64', model: 'c64', label: 'Commodore 64' },
  { sheet: 'commodore-128', model: 'c128', label: 'Commodore 128' },
  { sheet: 'commodore-vic-20', model: 'vic20', label: 'Commodore VIC-20' },
  { sheet: 'commodore-pet', model: 'pet8032', label: 'Commodore PET 8032' },
  { sheet: 'trs-80', model: 'trs80m1', label: 'TRS-80 Model I' },
  { sheet: 'osborne-1', model: 'osborne1', label: 'Osborne 1' },
  { sheet: 'coco', model: 'coco2', label: 'Tandy Color Computer 2' },
  { sheet: 'ti-99-4a', model: 'ti99-4a', label: 'TI-99/4A' },
  { sheet: 'thomson', model: 'mo5', label: 'Thomson MO5' },
  { sheet: 'commodore-plus-4', model: 'plus4', label: 'Commodore Plus/4' },
  { sheet: 'oric-atmos', model: 'atmos', label: 'Oric Atmos' },
  { sheet: 'philips-videopac', model: 'g7000', label: 'Philips Videopac G7000', cartridge: videopacSelectGame() },
  { sheet: 'sharp-mz-80', model: 'mz80k', label: 'Sharp MZ-80K' },
  { sheet: 'colecovision', model: 'colecovision', label: 'ColecoVision' },
  { sheet: 'sega-sc3000', model: 'sc3000-pal', label: 'Sega SC-3000', frames: 400 },
];

function shotsFor(args: readonly string[]): readonly Shot[] {
  if (args.length === 0) return SHOTS;
  return SHOTS.filter((s) => args.includes(s.model) || args.includes(s.sheet));
}

/** Boot `model`, settle it, and return the frame as a PNG. */
export async function screenPng(
  model: string, frames: number, cartridge?: Uint8Array,
): Promise<{ png: Uint8Array; width: number; height: number }> {
  await initMachine(model as never);
  if (cartridge) {
    const fitted = await state.spec.services.media.mount(cartridge, 'cartridge.bin');
    if (!fitted.ok) throw new Error(fitted.message);
  }
  state.spec.runUntil(frames);
  const width = state.spec.frameWidth;
  const height = state.spec.frameHeight;
  const png = encodePNG(state.spec.pixels, width, height);
  state.spec.destroy();
  return { png, width, height };
}

async function captureScreens(args: readonly string[]): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true });
  for (const shot of shotsFor(args)) {
    if (shot.byHand) continue;
    const frames = shot.frames ?? 150;
    try {
      const { png, width, height } = await screenPng(shot.model, frames, shot.cartridge);
      const file = path.join(OUT, `${shot.sheet}.png`);
      fs.writeFileSync(file, png);
      console.log(`${shot.sheet}.png  ${shot.model}  ${width}x${height}  ${png.length} bytes`);
    } catch (error) {
      console.error(`${shot.sheet}: ${shot.model} FAILED — ${(error as Error).message}`);
    }
  }
}

const [command, ...rest] = process.argv.slice(2);

if (command === 'screen') {
  await captureScreens(rest);
} else if (command === 'keyboard') {
  const { captureKeyboards } = await import('./machine-keyboards.ts');
  await captureKeyboards(shotsFor(rest), OUT);
} else {
  console.error('usage: machine-images.ts screen|keyboard [model...]');
  process.exitCode = 1;
}
