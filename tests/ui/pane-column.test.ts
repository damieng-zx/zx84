/**
 * Pane columns — a pane must live through changes to the panes around it.
 *
 * `create` hands out a new object per pane it makes, so a pane was kept if and
 * only if the same object comes back.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, onCleanup } from 'solid-js';
import { createPaneColumn } from '@/ui/pane-column.ts';
import { movePaneTo, resetLayout, togglePaneVisibility, type PaneColumn } from '@/ui/panes.ts';
import { setTranscribeMode } from '@/state/activity-state.ts';
import { setCurrentModel } from '@/state/machine-state.ts';

interface FakePane { id: string }

let dispose: () => void;
let gone: string[];

function mount(side: PaneColumn) {
  return createRoot((d) => {
    dispose = d;
    return createPaneColumn<FakePane>(side, (id) => {
      onCleanup(() => gone.push(id));
      return { id };
    });
  });
}

const find = (panes: FakePane[], id: string) => panes.find(p => p.id === id);
const ids = (panes: FakePane[]) => panes.map(p => p.id);

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  gone = [];
  setCurrentModel('zx48k');
  setTranscribeMode('off');
  resetLayout();
});

afterEach(() => {
  dispose();
  vi.unstubAllGlobals();
});

describe('pane column', () => {
  it('keeps the other panes when one is hidden, and drops only that one', () => {
    const panes = mount('left');
    const library = find(panes(), 'snapshot-panel');
    expect(library).toBeDefined();

    togglePaneVisibility('hardware-panel');

    expect(ids(panes())).not.toContain('hardware-panel');
    expect(find(panes(), 'snapshot-panel')).toBe(library);
    expect(gone).toEqual(['hardware-panel']);
  });

  it('keeps the other panes when one is shown, and puts it in its place', () => {
    togglePaneVisibility('hardware-panel');
    const panes = mount('left');
    const library = find(panes(), 'snapshot-panel');

    togglePaneVisibility('hardware-panel');

    expect(panes()[0].id).toBe('hardware-panel');
    expect(find(panes(), 'snapshot-panel')).toBe(library);
    expect(gone).toEqual([]);
  });

  it('is not touched by a pane toggled in another column', () => {
    const panes = mount('left');
    const before = [...panes()];
    togglePaneVisibility('sound-panel');
    expect(panes().length).toBe(before.length);
    expect(panes().every((p, i) => p === before[i])).toBe(true);
    expect(gone).toEqual([]);
  });

  it('keeps every pane when one moves within the column', () => {
    const panes = mount('left');
    const before = new Set(panes());

    movePaneTo('snapshot-panel', 'left', 'hardware-panel');

    expect(ids(panes()).slice(0, 2)).toEqual(['snapshot-panel', 'hardware-panel']);
    expect(panes().length).toBe(before.size);
    expect(panes().every(p => before.has(p))).toBe(true);
    expect(gone).toEqual([]);
  });

  it('keeps the other panes when text mode adds the text pane', () => {
    const panes = mount('right');
    const sound = find(panes(), 'sound-panel');
    expect(ids(panes())).not.toContain('text-panel');

    setTranscribeMode('text');

    expect(ids(panes())).toContain('text-panel');
    expect(find(panes(), 'sound-panel')).toBe(sound);
  });

  it('makes every pane again for another machine', () => {
    const panes = mount('left');
    const before = [...panes()];

    setCurrentModel('cpc6128');

    expect(panes().length).toBeGreaterThan(0);
    expect(panes().filter(p => before.includes(p))).toEqual([]);
    expect([...gone].sort()).toEqual(ids(before).sort());
  });
});
