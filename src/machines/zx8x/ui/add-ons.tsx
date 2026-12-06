/**
 * The ZX80/ZX81's own Peripherals-pane code: the ZX Printer's paper, drawn under
 * its row while it is fitted.
 */

import { createSignal, onCleanup } from 'solid-js';
import { setStatus } from '@/shell/context.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { activeZx8x } from './active.ts';
import { PRINTER_DOTS } from '../zx-printer.ts';

/** Aluminised paper and burnt dots, as RGBA. */
const PAPER = [0xd8, 0xd8, 0xd4, 0xff];
const INK = [0x20, 0x20, 0x28, 0xff];
const PREVIEW_ROWS = 96;

/** Draw `rows` printer rows (32 bytes each) starting at row `first`. */
function drawPaper(canvas: HTMLCanvasElement, paper: Uint8Array, first: number, rows: number): void {
  const height = Math.max(1, rows);
  canvas.width = PRINTER_DOTS;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(PRINTER_DOTS, height);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < PRINTER_DOTS; x++) {
      const burnt = (paper[(first + y) * 32 + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
      image.data.set(burnt ? INK : PAPER, (y * PRINTER_DOTS + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
}

/** The ZX Printer's output: a live preview of the end of the roll, which can
 *  be saved as a PNG or torn off. */
function Printout() {
  const [rows, setRows] = createSignal(0);
  let preview!: HTMLCanvasElement;
  let seen = -1;
  const refresh = (): void => {
    const printer = activeZx8x()?.printer;
    if (!printer || printer.version === seen) return;
    seen = printer.version;
    const count = printer.rowCount;
    setRows(count);
    const shown = Math.min(count, PREVIEW_ROWS);
    if (preview) drawPaper(preview, printer.paperRows(), count - shown, shown);
  };
  const timer = setInterval(refresh, 250);
  onCleanup(() => clearInterval(timer));

  const save = (): void => {
    const printer = activeZx8x()?.printer;
    if (!printer || printer.rowCount === 0) { setStatus('Nothing has been printed yet'); return; }
    const canvas = document.createElement('canvas');
    drawPaper(canvas, printer.paperRows(), 0, printer.rowCount);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'zx-printer.png';
      a.click();
      URL.revokeObjectURL(url);
      setStatus('Saved zx-printer.png');
    });
  };

  return (
    <div class="zx-printout">
      <canvas
        ref={preview}
        width={PRINTER_DOTS}
        height={1}
        style={{ width: '100%', 'image-rendering': 'pixelated', display: rows() ? 'block' : 'none' }}
      />
      <div class="multiface-row">
        <span style={{ 'font-size': '0.75rem', flex: '1 1 auto' }}>{rows() ? `${rows()} pixel rows printed` : 'No printout yet'}</span>
        <button class="btn btn-sm" style={{ width: 'auto' }} disabled={!rows()} onClick={save}>Save PNG</button>
        <button class="btn btn-sm" style={{ width: 'auto' }} disabled={!rows()} onClick={() => { activeZx8x()?.printer.clearPaper(); refresh(); }}>Tear off</button>
      </div>
    </div>
  );
}

export const zx8xAddOnUi: PeripheralUi = {
  details: { printer: Printout },
};
