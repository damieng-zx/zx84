/**
 * The 2600's switch panel in fixed design coordinates, measured from the
 * photograph named in SwitchPane.tsx after squaring it up.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';

export const PANEL_SCENE = { width: 616, height: 118 } as const;
/** The panel, inside its orange lines. */
export const PANEL_BOX: SceneBox = { x: 8, y: 7, width: 600, height: 104 };

export type PanelSwitchId = 'power' | 'color' | 'leftA' | 'rightA' | 'select' | 'reset';

export interface PanelLegend {
  readonly text: string;
  /** The middle of the word, or its left end. */
  readonly x: number;
  readonly y: number;
  readonly anchor: 'middle' | 'start';
}

export interface PlacedSwitch {
  readonly id: PanelSwitchId;
  /** The middle of the slot the lever moves in. */
  readonly x: number;
  /** The name over it, a line each. */
  readonly name: readonly string[];
  /** What its two ends are called, if it stays where it is put. */
  readonly ends: readonly [string, string] | null;
}

/** The slots, from the panel's top left. */
export const SLOT = { top: 34, height: 56, width: 21 } as const;
/** How far the lever's tip is from the middle of its slot, up or down. */
export const LEVER_THROW = 17;
/** The cartridge's opening. */
export const CARTRIDGE_BOX: SceneBox = { x: 220, y: 34, width: 174, height: 61 };
export const TITLE = { text: 'video computer system', x: 311, y: 25 } as const;

export const SWITCHES: readonly PlacedSwitch[] = [
  { id: 'power', x: 54, name: ['power'], ends: ['on', 'off'] },
  { id: 'color', x: 118, name: ['tv type'], ends: ['color', 'b\u00B7w'] },
  { id: 'leftA', x: 180, name: ['left', 'difficulty'], ends: ['a', 'b'] },
  { id: 'rightA', x: 434, name: ['right', 'difficulty'], ends: ['a', 'b'] },
  { id: 'select', x: 494, name: ['game', 'select'], ends: null },
  { id: 'reset', x: 555, name: ['game', 'reset'], ends: null },
];

/** Baselines of a name in two lines; one alone stands between them. */
const NAME_LINES = [18.5, 30.5] as const;
const END_LINES = [54, 78] as const;

/** Everything printed round a switch, from the panel's top left. */
export function legendsOf({ x, name, ends }: PlacedSwitch): readonly PanelLegend[] {
  const names = name.map((text, i): PanelLegend => ({
    text, x, y: name.length === 1 ? (NAME_LINES[0] + NAME_LINES[1]) / 2 : NAME_LINES[i], anchor: 'middle',
  }));
  const marks = (ends ?? []).map((text, i): PanelLegend => ({ text, x: x + 15, y: END_LINES[i], anchor: 'start' }));
  return [...names, ...marks];
}

/** Where a switch is worked: its slot and a little round it, in the scene. */
export const switchBox = ({ x }: PlacedSwitch): SceneBox => ({
  x: PANEL_BOX.x + x - 15, y: PANEL_BOX.y + SLOT.top - 3, width: 30, height: SLOT.height + 6,
});
