/**
 * The circuit boards 2600 cartridges were made on. The console gives a cartridge
 * 4K of addresses, so a larger one switches banks, each make of board in its own
 * way. Facts from docs/plans/atari-2600.md §6.2; addresses are the 13 bits the
 * console has.
 */

import { LOAD_BYTES } from './supercharger.ts';

export const K = 1024;

export type BoardId =
  | 'plain' | 'f8' | 'f6' | 'f4' | 'f8sc' | 'f6sc' | 'f4sc'
  | 'e0' | '3f' | 'fa' | 'e7' | 'f0' | 'fe' | 'ua' | 'cv' | 'dpc' | 'ar';

export interface BoardInfo {
  readonly id: BoardId;
  /** Its name in the Hardware pane: who used it, and what hackers call it. */
  readonly label: string;
  /** The sizes of image it can hold, in bytes. */
  readonly sizes: readonly number[];
}

export const BOARDS: readonly BoardInfo[] = [
  { id: 'plain', label: 'No bank switching', sizes: [2 * K, 4 * K] },
  { id: 'f8', label: 'Atari 8K (F8)', sizes: [8 * K] },
  { id: 'f8sc', label: 'Atari 8K + RAM (F8SC)', sizes: [8 * K] },
  { id: 'f6', label: 'Atari 16K (F6)', sizes: [16 * K] },
  { id: 'f6sc', label: 'Atari 16K + RAM (F6SC)', sizes: [16 * K] },
  { id: 'f4', label: 'Atari 32K (F4)', sizes: [32 * K] },
  { id: 'f4sc', label: 'Atari 32K + RAM (F4SC)', sizes: [32 * K] },
  { id: 'e0', label: 'Parker Brothers (E0)', sizes: [8 * K] },
  { id: '3f', label: 'Tigervision (3F)', sizes: [8 * K, 16 * K, 32 * K, 64 * K] },
  { id: 'fe', label: 'Activision (FE)', sizes: [8 * K] },
  { id: 'ua', label: 'UA Limited (UA)', sizes: [8 * K] },
  { id: 'fa', label: 'CBS RAM Plus (FA)', sizes: [12 * K] },
  { id: 'e7', label: 'M Network (E7)', sizes: [16 * K] },
  { id: 'f0', label: 'MegaBoy (F0)', sizes: [64 * K] },
  { id: 'cv', label: 'CommaVid (CV)', sizes: [2 * K, 4 * K] },
  // 8K of program and 2K of display data. Most copies have the chip's 255 random
  // numbers after them, which are worked out here.
  { id: 'dpc', label: 'Activision DPC (Pitfall II)', sizes: [10 * K, 10 * K + 255] },
  { id: 'ar', label: 'Starpath Supercharger (AR)', sizes: [1, 2, 3, 4, 5, 6, 7, 8].map(loads => loads * LOAD_BYTES) },
];

export const boardInfo = (id: BoardId): BoardInfo => BOARDS.find(b => b.id === id)!;
export const isBoardId = (id: string): id is BoardId => BOARDS.some(b => b.id === id);
/** The boards an image of `size` bytes could be from, commonest first. */
export const boardsFor = (size: number): readonly BoardInfo[] => BOARDS.filter(b => b.sizes.includes(size));
