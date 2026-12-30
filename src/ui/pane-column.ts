/**
 * The panes shown in one layout column, kept alive as the layout changes.
 *
 * Showing, hiding or moving a pane must leave every other pane as it is: a pane
 * holds state of its own (a search, a scroll position, a catalogue it fetched),
 * and building it again throws that away.
 *
 * Another machine does build them all again. Panes count on it: the register
 * panel lays itself out once, and a `<select>` whose options change under it
 * loses the choice it was showing.
 */

import { createMemo, mapArray, type Accessor } from 'solid-js';
import { paneOrder, isPaneUserHidden, type PaneColumn } from '@/ui/panes.ts';
import { machineCaps } from '@/state/machine-caps.ts';
import { currentModel, currentLocale } from '@/state/machine-state.ts';
import { transcribeMode } from '@/state/activity-state.ts';

/** The ids of the panes to show in a column, in order. */
function shownPanes(side: PaneColumn): string[] {
  const unavailable = machineCaps().hiddenPanes;
  const textMode = transcribeMode() !== 'off';
  return paneOrder()
    .filter(p => p.sidebar === side)
    .map(p => p.id)
    .filter(id => !isPaneUserHidden(id))
    .filter(id => !unavailable.includes(id))
    .filter(id => id !== 'text-panel' || textMode);
}

/** The column's panes, each made by `create` once for as long as it is shown. */
export function createPaneColumn<T>(side: PaneColumn, create: (id: string) => T): Accessor<T[]> {
  const ids = createMemo(() => shownPanes(side));
  const machine = createMemo(() => `${currentModel()}/${currentLocale()}`);
  const panes = createMemo(() => {
    machine(); // track: another machine starts the column afresh
    return createMemo(mapArray(ids, create));
  });
  return () => panes()();
}
