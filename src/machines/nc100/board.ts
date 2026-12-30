/**
 * What differs from one model to the next: the memory fitted, the LCD, and how
 * the gate array lays out its interrupt and status bits. The NC200 is the NC100's
 * design with twice the memory and screen, a floppy drive, a backlight and
 * another make of clock, and its gate array's registers were rearranged to suit.
 * The NC150 came between them: the NC100's board with the NC200's memory.
 */

import {
  IRQ_KEYSCAN, IRQ_PARALLEL_ACK, IRQ_UART_RX, IRQ_UART_TX,
  NC100_LCD_HEIGHT, NC100_RAM_SIZE, NC100_ROM_SIZE,
  NC200_IRQ_FDC, NC200_IRQ_KEYSCAN, NC200_IRQ_PARALLEL_ACK, NC200_IRQ_POWER, NC200_IRQ_UART_RX,
  NC200_LCD_HEIGHT, NC200_RAM_SIZE, NC200_ROM_SIZE,
} from './constants.ts';
import type { Nc100Model } from './models.ts';

export interface NcBoard {
  readonly name: string;
  readonly romSize: number;
  readonly ramSize: number;
  readonly lcdLines: number;
  /** The bits of port 00h that place the display: A15-A12, or A15-A13. */
  readonly displayMask: number;

  /** Interrupt bits. 0 is a source the model does not have. */
  readonly irq: {
    readonly uartRx: number;
    readonly uartTx: number;
    readonly parallelAck: number;
    readonly keyScan: number;
    readonly power: number;
    readonly fdc: number;
  };
  /** The bits of port 90h that are driven. */
  readonly statusMask: number;
  /** Reading the last key byte acknowledges the key-scan interrupt. */
  readonly keyReadAcknowledges: boolean;

  /** A µPD765A and one 3.5" drive, with their lines on ports 20h and 30h. */
  readonly floppy: boolean;
  readonly backlight: boolean;
  /** The clock chip. */
  readonly clock: 'tc8521' | 'mc146818';
  /** T-states the firmware gets to switch itself off in (see nonvolatile.ts). */
  readonly powerDownLimit: number;
  /** The same while the drive is running, when it first finishes with the disk. */
  readonly powerDownLimitBusy: number;
}

const NC100: NcBoard = {
  name: 'Amstrad NC100',
  romSize: NC100_ROM_SIZE,
  ramSize: NC100_RAM_SIZE,
  lcdLines: NC100_LCD_HEIGHT,
  displayMask: 0xf0,
  irq: {
    uartRx: IRQ_UART_RX, uartTx: IRQ_UART_TX, parallelAck: IRQ_PARALLEL_ACK, keyScan: IRQ_KEYSCAN,
    power: 0, fdc: 0,
  },
  statusMask: 0x0f,
  keyReadAcknowledges: true,
  floppy: false,
  backlight: false,
  clock: 'tc8521',
  // The A2 ROM takes about 60,000.
  powerDownLimit: 400_000,
  powerDownLimitBusy: 400_000,
};

const NC150: NcBoard = {
  ...NC100,
  name: 'Amstrad NC150',
  romSize: NC200_ROM_SIZE,
  ramSize: NC200_RAM_SIZE,
};

const NC200: NcBoard = {
  name: 'Amstrad NC200',
  romSize: NC200_ROM_SIZE,
  ramSize: NC200_RAM_SIZE,
  lcdLines: NC200_LCD_HEIGHT,
  displayMask: 0xe0,
  irq: {
    // Amstrad's document calls bit 2 "serial (Tx OR Rx)". The firmware leaves the
    // transmitter enabled and only looks for a received byte there, so a transmitter
    // that is ready all day cannot be holding the line.
    uartRx: NC200_IRQ_UART_RX, uartTx: 0,
    parallelAck: NC200_IRQ_PARALLEL_ACK, keyScan: NC200_IRQ_KEYSCAN,
    power: NC200_IRQ_POWER, fdc: NC200_IRQ_FDC,
  },
  statusMask: 0xff,
  keyReadAcknowledges: false,
  floppy: true,
  backlight: true,
  clock: 'mc146818',
  // The v2.01 ROM takes about 5,000. With the drive going it is deaf to the button
  // until it is done with the disk: ten seconds for that.
  powerDownLimit: 2_000_000,
  powerDownLimitBusy: 46_000_000,
};

const BOARDS: Readonly<Record<Nc100Model, NcBoard>> = { nc100: NC100, nc150: NC150, nc200: NC200 };

export function ncBoard(model: Nc100Model): NcBoard { return BOARDS[model]; }
