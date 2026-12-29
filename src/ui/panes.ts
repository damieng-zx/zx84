/**
 * Pane order and collapse state, persisted to localStorage.
 */

import { createSignal } from 'solid-js';

/** Where a docked pane sits: a sidebar, or the centre column below the keyboard. */
export type PaneColumn = 'left' | 'right' | 'center';

export interface PanePosition {
  id: string;
  sidebar: PaneColumn;
}

/** Panes that can use the centre column's width; the rest stay in the sidebars. */
const CENTER_PANES = new Set<string>(['analyzer-panel', 'equalizer-panel', 'notes-panel']);

export function canDockIn(id: string, column: PaneColumn): boolean {
  return column !== 'center' || CENTER_PANES.has(id);
}

/**
 * The browser's own resize grip in a floating pane's bottom-right corner. It
 * has no element of its own to hit-test against, so its area is reserved by
 * hand: a press inside it is the browser resizing, and must not also start a
 * move, or the pane wanders off under the pointer as it grows.
 */
const RESIZE_GRIP = 18;

/** Whether a point falls in the corner the browser resizes from. */
export function inResizeGrip(
  rect: { right: number; bottom: number },
  x: number,
  y: number,
): boolean {
  return x > rect.right - RESIZE_GRIP && y > rect.bottom - RESIZE_GRIP;
}

/** Where a floating pane sits, in viewport pixels. */
export interface PaneFloat {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ORDER_KEY = 'zx84-pane-order';
const COLLAPSE_KEY = 'zx84-collapsed';
const HIDDEN_KEY = 'zx84-panes-hidden';
const LIBRARY_KEY = 'zx84-library-visible';
const FLOAT_KEY = 'zx84-pane-floats';

/**
 * Panes hidden from the sidebar by default — the developer/debugging panes.
 * Each can be re-shown individually via the toolbar "Panes" menu.
 */
export const DEV_PANES = new Set<string>([
  'sysvar-panel', 'basic-panel', 'basic-vars-panel',
  'banks-panel', 'disasm-panel', 'memory-panel', 'font-panel',
]);

/**
 * Human-readable pane labels for the toolbar "Panes" menu. Keep in sync with
 * the `label` prop passed to each `<Pane>` in its component.
 */
export const PANE_LABELS: Record<string, string> = {
  'hardware-panel': 'Hardware',
  'peripherals-panel': 'Peripherals',
  'snapshot-panel': 'Load / Save',
  'rom-panel': 'ROM / Carts',
  'drive-panel': 'Drives',
  'microdrive-panel': 'Microdrives',
  'tape-panel': 'Tape',
  'sound-panel': 'Sound',
  'analyzer-panel': 'Spectrum Analyzer',
  'equalizer-panel': 'Equalizer',
  'notes-panel': 'Music notes',
  'display-pane': 'Display',
  'monitor-pane': 'Monitor',
  'joystick-panel': 'Joysticks',
  'mouse-panel': 'Mouse',
  'font-panel': 'Fonts',
  'sysvar-panel': 'System Variables',
  'basic-panel': 'BASIC Listing',
  'basic-vars-panel': 'BASIC Variables',
  'banks-panel': 'Memory Layout',
  'disasm-panel': 'Debugger',
  'memory-panel': 'Memory',
  'text-panel': 'Text',
  'keyboard-panel': 'Keyboard',
};

/**
 * Ordered groups for the toolbar "Panes" submenu. Panes are assigned to a
 * group; groups appear in this order. Panes with no group assignment appear
 * after the last group.
 */
export const PANE_GROUP_ORDER = [
  'System',
  'Media',
  'Input',
  'Audio-Visual',
  'Developer',
];

/**
 * Pane → group mapping. Every pane with a PANE_LABELS entry should have a group
 * assignment so it appears under a heading in the Panes submenu.
 */
export const PANE_GROUPS: Record<string, string> = {
  'tape-panel': 'Media',
  'drive-panel': 'Media',
  'microdrive-panel': 'Media',
  'keyboard-panel': 'Input',
  'joystick-panel': 'Input',
  'mouse-panel': 'Input',
  'display-pane': 'Audio-Visual',
  'monitor-pane': 'Audio-Visual',
  'sound-panel': 'Audio-Visual',
  'analyzer-panel': 'Audio-Visual',
  'equalizer-panel': 'Audio-Visual',
  'notes-panel': 'Audio-Visual',
  'hardware-panel': 'System',
  'peripherals-panel': 'System',
  'snapshot-panel': 'System',
  'rom-panel': 'System',
  'font-panel': 'Developer',
  'sysvar-panel': 'Developer',
  'basic-panel': 'Developer',
  'basic-vars-panel': 'Developer',
  'banks-panel': 'Developer',
  'disasm-panel': 'Developer',
  'memory-panel': 'Developer',
  'text-panel': 'Developer',
};

// ── Default pane layout ─────────────────────────────────────────────────

const DEFAULT_ORDER: PanePosition[] = [
  // Left: core machine controls.
  { id: 'hardware-panel', sidebar: 'left' },
  { id: 'peripherals-panel', sidebar: 'left' },
  { id: 'snapshot-panel', sidebar: 'left' },
  { id: 'rom-panel', sidebar: 'left' },
  { id: 'drive-panel', sidebar: 'left' },
  { id: 'microdrive-panel', sidebar: 'left' },
  { id: 'tape-panel', sidebar: 'left' },
  // Right: peripherals/output, then the dev panes (hidden by default).
  { id: 'sound-panel', sidebar: 'right' },
  { id: 'display-pane', sidebar: 'right' },
  { id: 'monitor-pane', sidebar: 'right' },
  // The keyboard pane lives under the screen in #main, not a sidebar — it has
  // no PANE_COMPONENTS entry so it never renders in a sidebar. It's listed here
  // only so it appears in the "Panes" show/hide menu (sidebar value unused).
  { id: 'keyboard-panel', sidebar: 'right' },
  { id: 'joystick-panel', sidebar: 'right' },
  { id: 'mouse-panel', sidebar: 'right' },
  { id: 'font-panel', sidebar: 'right' },
  { id: 'sysvar-panel', sidebar: 'right' },
  { id: 'basic-panel', sidebar: 'right' },
  { id: 'basic-vars-panel', sidebar: 'right' },
  { id: 'banks-panel', sidebar: 'right' },
  { id: 'disasm-panel', sidebar: 'right' },
  { id: 'memory-panel', sidebar: 'right' },
  { id: 'text-panel', sidebar: 'right' },
  // Centre column, below the keyboard.
  { id: 'analyzer-panel', sidebar: 'center' },
  { id: 'equalizer-panel', sidebar: 'center' },
  { id: 'notes-panel', sidebar: 'center' },
];

// Panes that depend on machine-specific memory layouts/peripherals and are
// hidden per machine are now declared by each machine's descriptor
// (`descriptor.ui.hiddenPanes`) and applied generically in app.tsx — no
// machine-kind list lives here any more.

function loadPaneOrder(): PanePosition[] {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    if (raw) {
      const saved: PanePosition[] = JSON.parse(raw);
      // Merge: use saved order but ensure all default panes exist
      // and remove any panes no longer in defaults
      const defaultIds = new Set(DEFAULT_ORDER.map(p => p.id));
      const savedIds = new Set(saved.map(p => p.id));
      const merged = saved.filter(p => defaultIds.has(p.id));
      // A pane added since the layout was saved goes in after the pane it
      // follows by default (on that pane's side), not at the very end. Sides are
      // only inherited between the sidebars: the centre is not for every pane.
      DEFAULT_ORDER.forEach((def, i) => {
        if (savedIds.has(def.id)) return;
        const before = i > 0 ? merged.findIndex(p => p.id === DEFAULT_ORDER[i - 1].id) : -1;
        if (before < 0) { merged.push(def); return; }
        const beside = merged[before].sidebar;
        const sidebar = def.sidebar === 'center' || beside === 'center' ? def.sidebar : beside;
        merged.splice(before + 1, 0, { ...def, sidebar });
      });
      return merged;
    }
  } catch { /* */ }
  return [...DEFAULT_ORDER];
}

const DEFAULT_COLLAPSED = new Set<string>(['sound-panel', 'analyzer-panel', 'equalizer-panel', 'notes-panel', 'mouse-panel']);

function loadCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY);
    if (raw) return new Set(JSON.parse(raw));
  } catch { /* */ }
  return new Set(DEFAULT_COLLAPSED);
}

/**
 * Per-pane visibility chosen by the user via the toolbar "Panes" menu. Defaults
 * to the dev/debug panes being hidden. Migrates the legacy single dev-tools
 * toggle (`zx84-devtools-hidden`) on first read.
 */
function loadUserHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    if (raw) return new Set(JSON.parse(raw));
    const legacy = localStorage.getItem('zx84-devtools-hidden');
    if (legacy !== null) return legacy === '1' ? new Set(DEV_PANES) : new Set();
  } catch { /* */ }
  return new Set(DEV_PANES);
}

// The Software Library pane is hidden by default; summon it via the Library
// button in the Load/Save pane.
function loadLibraryVisible(): boolean {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (raw !== null) return raw === '1';
  } catch { /* */ }
  return false;
}

function loadFloats(): Record<string, PaneFloat> {
  try {
    const raw = localStorage.getItem(FLOAT_KEY);
    if (!raw) return {};
    const saved = JSON.parse(raw) as Record<string, Partial<PaneFloat>>;
    const floats: Record<string, PaneFloat> = {};
    for (const [id, at] of Object.entries(saved)) {
      // A float needs a whole box to place; anything short of one docks.
      if (typeof at?.x === 'number' && typeof at.y === 'number'
        && typeof at.width === 'number' && typeof at.height === 'number') {
        floats[id] = { x: at.x, y: at.y, width: at.width, height: at.height };
      }
    }
    return floats;
  } catch { /* */ }
  return {};
}

// ── Signals ─────────────────────────────────────────────────────────────

const _paneOrder = createSignal<PanePosition[]>(loadPaneOrder());
export const paneOrder = _paneOrder[0];
const _setPaneOrder = _paneOrder[1];

const _collapsedPanes = createSignal<Set<string>>(loadCollapsed());
export const collapsedPanes = _collapsedPanes[0];
const _setCollapsedPanes = _collapsedPanes[1];

const _userHiddenPanes = createSignal<Set<string>>(loadUserHidden());
export const userHiddenPanes = _userHiddenPanes[0];
const _setUserHiddenPanes = _userHiddenPanes[1];

const _paneFloats = createSignal<Record<string, PaneFloat>>(loadFloats());
export const paneFloats = _paneFloats[0];
const _setPaneFloats = _paneFloats[1];

const _libraryVisible = createSignal<boolean>(loadLibraryVisible());
export const libraryVisible = _libraryVisible[0];
const _setLibraryVisible = _libraryVisible[1];

// ── Actions ─────────────────────────────────────────────────────────────

export function savePaneOrder(): void {
  try { localStorage.setItem(ORDER_KEY, JSON.stringify(paneOrder())); } catch { /* */ }
}

export function setPaneOrder(order: PanePosition[]): void {
  _setPaneOrder(order);
  savePaneOrder();
}

export function toggleCollapsed(id: string): void {
  const set = new Set(collapsedPanes());
  if (set.has(id)) {
    set.delete(id);
  } else {
    set.add(id);
  }
  _setCollapsedPanes(set);
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set])); } catch { /* */ }
}

export function isCollapsed(id: string): boolean {
  return collapsedPanes().has(id);
}

/**
 * Whether a pane is drawn folded up to its title bar. A floating pane never is:
 * undocked it has no title bar to click, so one folded before it was torn out
 * would be an invisible, unrecoverable box. Its collapsed state is kept for when
 * it is docked again.
 */
export function isFolded(id: string): boolean {
  return collapsedPanes().has(id) && paneFloat(id) === null;
}

/** Show/hide a single pane (toggled from the toolbar "Panes" menu). */
export function togglePaneVisibility(id: string): void {
  const set = new Set(userHiddenPanes());
  if (set.has(id)) set.delete(id); else set.add(id);
  _setUserHiddenPanes(set);
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...set])); } catch { /* */ }
}

/** Where a pane is floating, or null while it is docked in the layout. */
export function paneFloat(id: string): PaneFloat | null {
  return paneFloats()[id] ?? null;
}

function writeFloats(next: Record<string, PaneFloat>): void {
  _setPaneFloats(next);
  try { localStorage.setItem(FLOAT_KEY, JSON.stringify(next)); } catch { /* */ }
}

/** Tear a pane out of the layout, or move/resize one already floating. */
export function setPaneFloat(id: string, patch: Partial<PaneFloat>): void {
  const current = paneFloats()[id] ?? { x: 40, y: 40, width: 640, height: 260 };
  writeFloats({ ...paneFloats(), [id]: { ...current, ...patch } });
}

/** Put a floating pane back where it belongs in the layout. */
export function dockPane(id: string): void {
  if (!(id in paneFloats())) return;
  const next = { ...paneFloats() };
  delete next[id];
  writeFloats(next);
}

/** Show/hide the Software Library pane (toggled from the Load/Save pane). */
export function toggleLibrary(): void {
  const next = !libraryVisible();
  _setLibraryVisible(next);
  try { localStorage.setItem(LIBRARY_KEY, next ? '1' : '0'); } catch { /* */ }
}

/** True when the user has hidden a pane via the toolbar "Panes" menu. */
export function isPaneUserHidden(id: string): boolean {
  return userHiddenPanes().has(id);
}

/**
 * Restore the pane layout to defaults: order + sidebars, collapse/expand state,
 * and per-pane visibility. (Pane *settings* are reset separately via the
 * per-pane reset handlers.)
 */
export function resetLayout(): void {
  setPaneOrder([...DEFAULT_ORDER]);

  const collapsed = new Set(DEFAULT_COLLAPSED);
  _setCollapsedPanes(collapsed);
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed])); } catch { /* */ }

  const hidden = new Set(DEV_PANES);
  _setUserHiddenPanes(hidden);
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])); } catch { /* */ }
}

// ── Reset registry ──────────────────────────────────────────────────────
// Each pane that supports "reset to defaults" registers its handler here while
// mounted, so the toolbar Reset menu can drive them all from one place.

export interface ResetEntry { id: string; label: string; reset: () => void; }

const _resetEntries = createSignal<ResetEntry[]>([]);
export const resetEntries = _resetEntries[0];
const _setResetEntries = _resetEntries[1];

export function registerResetter(entry: ResetEntry): void {
  _setResetEntries(prev => [...prev.filter(e => e.id !== entry.id), entry]);
}

export function unregisterResetter(id: string): void {
  _setResetEntries(prev => prev.filter(e => e.id !== id));
}

/** Reset entries ordered to match the pane layout (paneOrder), for a stable menu. */
export function orderedResetEntries(): ResetEntry[] {
  const ids = paneOrder().map(p => p.id);
  return [...resetEntries()].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
}

export function movePaneTo(paneId: string, targetSidebar: PaneColumn, beforeId: string | null): void {
  const order = paneOrder().filter(p => p.id !== paneId);
  const entry: PanePosition = { id: paneId, sidebar: targetSidebar };

  if (beforeId) {
    const idx = order.findIndex(p => p.id === beforeId);
    if (idx >= 0) {
      order.splice(idx, 0, entry);
    } else {
      order.push(entry);
    }
  } else {
    // Find last pane in target sidebar and insert after it
    let lastIdx = -1;
    for (let i = 0; i < order.length; i++) {
      if (order[i].sidebar === targetSidebar) lastIdx = i;
    }
    order.splice(lastIdx + 1, 0, entry);
  }

  setPaneOrder(order);
}
