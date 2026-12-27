import { createMemo, createSignal, Show, For, type Accessor, type JSX } from 'solid-js';
import { HiOutlineEllipsisVertical } from 'solid-icons/hi';
import { Pane } from '@/ui/components/Pane.tsx';
import { SliderRow } from '@/ui/components/Slider.tsx';
import { DropDownMenuButton } from '@/ui/components/DropDownMenuButton.tsx';
import { openFile } from '@/ui/file-picker.ts';
import { downloadFile } from '@/shell/download.ts';
import { setStatus } from '@/shell/context.ts';
import {
  addMonitors, currentMonitor, deleteMonitor, myMonitorId, myMonitors, pickedMonitor, saveMonitor, selectMonitor,
} from '@/store/monitors.ts';
import {
  cleanName, decodeMonitorFile, encodeMonitorFile, MAX_NAME, monitorFilename, type SavedMonitor,
} from '@/display/monitor-file.ts';
import {
  brightness, setBrightness, contrast, setContrast,
  saturation, setSaturation, gamma, setGamma,
  smoothing, setSmoothing, curvature, setCurvature, scanlines, setScanlines,
  maskType, setMaskType, maskStrength, setMaskStrength, maskPitch, setMaskPitch, wires, setWires, wireCount, setWireCount,
  curvatureMode, setCurvatureMode, glow, setGlow, persistence, setPersistence,
  lightOutput, setLightOutput, whitePoint, setWhitePoint, blackLevel, setBlackLevel,
  attrGrid, setAttrGrid, panel, setPanel, subpixels, setSubpixels, response, setResponse, viewAngle, setViewAngle,
  edgeLight, setEdgeLight, invert, setInvert, uneven, setUneven, unlit, setUnlit, shadow, setShadow, grain, setGrain, shades, setShades, dither, setDither, banding, setBanding,
  monitorOpen, setMonitorOpen, convergence, setConvergence, roll, setRoll, signalType, setSignalType,
  noise, setNoise, crossTalk, setCrossTalk, chromaNoise, setChromaNoise, ghosting, setGhosting, detune, setDetune, phosphor, setPhosphor, renderer,
  persistSetting, resetSettingsGroup,
} from '@/store/settings.ts';
import { applyDisplaySettings, applyScreenLook, lcdSelected } from '@/shell/settings.ts';
import {
  isTubeMask, MASK_APERTURE, MASK_NONE, MASK_SHADOW, MASK_SLOT,
  parseSignal, SIGNALS, TUBE_CYLINDRICAL, TUBE_FLAT, TUBE_SPHERICAL,
} from '@/display/look.ts';
import { CUSTOM_PRESET, MONITOR_PRESETS, MONITOR_RANGES, type NumericMonitorKey } from '@/display/monitor-presets.ts';
import { ALL_SHADES, DITHER_DISPLAY, DITHER_MACHINE, DITHER_NONE, PANELS, parsePanel, SUBPIXELS_BGR, SUBPIXELS_NONE, SUBPIXELS_RGB } from '@/display/lcd.ts';
import { PHOSPHORS, parsePhosphor } from '@/display/phosphor.ts';

const PRESET_GROUPS = [...new Set(MONITOR_PRESETS.map(p => p.group))]
  .map(label => ({ label, presets: MONITOR_PRESETS.filter(p => p.group === label) }));

const MASKS = [
  { value: MASK_NONE, label: 'None' },
  { value: MASK_SHADOW, label: 'Shadow mask' },
  { value: MASK_SLOT, label: 'Slot mask' },
  { value: MASK_APERTURE, label: 'Aperture grille' },
];

const TUBES = [
  { value: TUBE_FLAT, label: 'Flat' },
  { value: TUBE_SPHERICAL, label: 'Spherical' },
  { value: TUBE_CYLINDRICAL, label: 'Cylindrical' },
];

const DITHERS = [
  { value: DITHER_NONE, label: 'None' },
  { value: DITHER_MACHINE, label: 'On machine' },
  { value: DITHER_DISPLAY, label: 'On display' },
];

const SUBPIXELS = [
  { value: SUBPIXELS_NONE, label: 'None' },
  { value: SUBPIXELS_RGB, label: 'RGB' },
  { value: SUBPIXELS_BGR, label: 'BGR' },
];

/** A slider for one Monitor setting: store it, save it, show it. */
function LookSlider(props: {
  label: string; id: NumericMonitorKey; value: Accessor<number>; set: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <SliderRow label={props.label} id={props.id} min={MONITOR_RANGES[props.id][0]} max={MONITOR_RANGES[props.id][1]}
      value={props.value} format={props.format}
      onInput={(v) => { props.set(v); persistSetting(props.id, v); applyScreenLook(); }} />
  );
}

/** For a tube. Also offered with the Canvas renderer, which can do nothing else here. */
function PhosphorRow() {
  return (
    <div class="slider-row">
      <span class="slider-label">Phosphor</span>
      <select id="phosphor-select" value={phosphor()} onChange={(e) => {
        const v = parsePhosphor((e.target as HTMLSelectElement).value);
        setPhosphor(v);
        persistSetting('phosphor', v);
        applyScreenLook();
      }}>
        <For each={PHOSPHORS}>{(p) => <option value={p.id}>{p.label}</option>}</For>
      </select>
    </div>
  );
}

/** For a plasma panel, which makes its own light: nothing here is about a
 *  backlight, a reflector or a crystal. */
function PlasmaRows() {
  return (
    <>
    <LookSlider label="Light" id="light-output" value={lightOutput} set={setLightOutput} />
    <LookSlider label="Glow" id="glow" value={glow} set={setGlow} />
    <LookSlider label="Unlit pixels" id="unlit" value={unlit} set={setUnlit} />
    <LookSlider label="Uneven light" id="uneven" value={uneven} set={setUneven} />
    <LookSlider label="Banding" id="banding" value={banding} set={setBanding} />
    <LookSlider label="Pixel grid" id="mask-strength" value={maskStrength} set={setMaskStrength} />
    </>
  );
}

/** The controls of a flat panel, in place of those of a tube. */
function PanelGroup() {
  return (
    <Group name="Panel">
    <div class="slider-row">
      <span class="slider-label">Type</span>
      <select id="panel-select" value={panel()} onChange={(e) => {
        const v = parsePanel((e.target as HTMLSelectElement).value);
        setPanel(v);
        persistSetting('panel', v);
        applyScreenLook();
      }}>
        <For each={PANELS}>{(p) => <option value={p.id}>{p.label}</option>}</For>
      </select>
    </div>
    <label class="slider-row" title="Swap light and dark, so that a program's paper is ink and its ink is paper.">
      <span class="slider-label">Invert</span>
      <input type="checkbox" id="invert" checked={invert() === 1} onChange={(e) => {
        const v = e.currentTarget.checked ? 1 : 0;
        setInvert(v);
        persistSetting('invert', v);
        applyScreenLook();
      }} />
    </label>
    <LookSlider label="Shades" id="shades" value={shades} set={setShades}
      format={v => (v < ALL_SHADES ? `${v}` : 'All')} />
    <Show when={shades() < ALL_SHADES}>
    <div class="slider-row" title="Make up the shades between with patterns of dots: in the machine's own pixels, or in the finer ones of the display.">
      <span class="slider-label">Dither</span>
      <select id="dither-select" value={dither()} onChange={(e) => {
        const v = Number((e.target as HTMLSelectElement).value);
        setDither(v);
        persistSetting('dither', v);
        applyScreenLook();
      }}>
        <For each={DITHERS}>{(d) => <option value={d.value}>{d.label}</option>}</For>
      </select>
    </div>
    </Show>
    <Show when={panel() !== 'plasma'} fallback={<PlasmaRows />}>
    <LookSlider label="Backlight" id="light-output" value={lightOutput} set={setLightOutput} />
    <LookSlider label="White" id="white-point" value={whitePoint} set={setWhitePoint}
      format={v => `${v * 100}K`} />
    <LookSlider label="Edge light" id="edge-light" value={edgeLight} set={setEdgeLight} />
    <LookSlider label="Uneven light" id="uneven" value={uneven} set={setUneven} />
    <LookSlider label="Banding" id="banding" value={banding} set={setBanding} />
    <LookSlider label="Light leak" id="black-level" value={blackLevel} set={setBlackLevel} />
    <LookSlider label="Response" id="response" value={response} set={setResponse}
      format={v => `${v}ms`} />
    <LookSlider label="View angle" id="view-angle" value={viewAngle} set={setViewAngle} />
    <LookSlider label="Pixel grid" id="mask-strength" value={maskStrength} set={setMaskStrength} />
    <Show when={panel() === 'color'} fallback={<>
      <LookSlider label="Unlit pixels" id="unlit" value={unlit} set={setUnlit} />
      <LookSlider label="Shadow" id="shadow" value={shadow} set={setShadow} />
      <LookSlider label="Grain" id="grain" value={grain} set={setGrain} />
    </>}>
    <div class="slider-row" title="The red, green and blue stripes that make up each pixel. They need a scale of 2x or more.">
      <span class="slider-label">Subpixels</span>
      <select id="subpixels-select" value={subpixels()} onChange={(e) => {
        const v = Number((e.target as HTMLSelectElement).value);
        setSubpixels(v);
        persistSetting('subpixels', v);
        applyScreenLook();
      }}>
        <For each={SUBPIXELS}>{(s) => <option value={s.value}>{s.label}</option>}</For>
      </select>
    </div>
    </Show>
    </Show>
    <LookSlider label="Softness" id="smoothing" value={smoothing} set={setSmoothing} />
    </Group>
  );
}

/** Some of the sliders, folded away under a heading. */
function Group(props: { name: string; children: JSX.Element }) {
  const open = () => monitorOpen().split(' ').includes(props.name);
  return (
    <details class="pane-details" open={open()} onToggle={(e) => {
      if (e.currentTarget.open === open()) return;
      const others = monitorOpen().split(' ').filter(n => n && n !== props.name);
      const v = (e.currentTarget.open ? [...others, props.name] : others).join(' ');
      setMonitorOpen(v);
      persistSetting('monitor-open', v);
    }}>
      <summary>
        <svg class="twisty" width="10" height="10" viewBox="0 0 10 10">
          <path d="M2,3 L8,3 L5,8 Z" fill="currentColor" />
        </svg>
        {props.name}
      </summary>
      {props.children}
    </details>
  );
}

const NOT_KEPT = 'Monitor save failed: this browser is not storing settings';

/** Ask what to call the current settings. */
function SaveForm(props: { name: string; done: () => void }) {
  const [name, setName] = createSignal(props.name);
  const replaces = () => myMonitors().some(m => m.name === cleanName(name()));
  return (
    <form class="monitor-save" onSubmit={(e) => {
      e.preventDefault();
      const clean = cleanName(name());
      if (!clean) return;
      const replaced = replaces();
      setStatus(!saveMonitor(clean) ? NOT_KEPT : replaced ? `Updated "${clean}"` : `Saved "${clean}"`);
      props.done();
    }}>
      <input type="text" aria-label="Monitor name" placeholder="Name this monitor" maxLength={MAX_NAME}
        value={name()} onInput={(e) => setName(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') props.done(); }}
        ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })} />
      <button type="submit" class="btn btn-sm" disabled={!cleanName(name())}>{replaces() ? 'Replace' : 'Save'}</button>
      <button type="button" class="btn btn-sm" onClick={() => props.done()}>Cancel</button>
    </form>
  );
}

function exportMonitors(monitors: readonly SavedMonitor[]): void {
  downloadFile(encodeMonitorFile(monitors), monitorFilename(monitors));
}

async function importMonitors(): Promise<void> {
  const files = await openFile({ id: 'zx84-monitor', extensions: ['.json'], multiple: true });
  if (!files) return;
  // Read every file before keeping anything from the first.
  const monitors: SavedMonitor[] = [];
  for (const file of files) {
    try {
      monitors.push(...decodeMonitorFile(file.data));
    } catch (err) {
      setStatus(`Import failed: ${file.name}: ${(err as Error).message}`);
      return;
    }
  }
  const added = addMonitors(monitors);
  if (!added) { setStatus(NOT_KEPT); return; }
  if (added.length === 1) {
    selectMonitor(myMonitorId(added[0]));
    applyScreenLook();
  }
  setStatus(added.length === 0 ? 'You already have every monitor in that file'
    : added.length === 1 ? `Imported "${added[0]}"` : `Imported ${added.length} monitors`);
}

export function MonitorPane() {
  const [saving, setSaving] = createSignal(false);
  const choose = (id: string) => { selectMonitor(id); applyScreenLook(); };
  /** The saved monitor on screen, as it was saved. */
  const mine = () => {
    const picked = pickedMonitor();
    return picked && currentMonitor() === myMonitorId(picked.name) ? picked : null;
  };
  /** The saved monitor on screen, but adjusted since. */
  const adjusted = () => (currentMonitor() === CUSTOM_PRESET ? pickedMonitor() : null);

  /** Every monitor, a submenu to a group. Ticked, so that the menu stays open
   *  while someone tries one after another; only the tick is redrawn, as a new
   *  menu would close the submenu under the pointer. */
  const monitors = createMemo(() => {
    const item = (m: { id: string; label: string }) =>
      ({ value: m.id, label: m.label, get checked() { return m.id === currentMonitor(); } });
    const group = (label: string, list: readonly { id: string; label: string }[]) =>
      ({ value: label, label, children: list.map(item) });
    const mine = myMonitors().map(m => ({ id: myMonitorId(m.name), label: m.name }));
    return [
      // A group of one needs no submenu.
      ...PRESET_GROUPS.map(g => (g.presets.length === 1 ? item(g.presets[0]) : group(g.label, g.presets))),
      ...(mine.length ? [group('My monitors', mine)] : []),
    ];
  });
  const label = () => {
    const id = currentMonitor();
    return MONITOR_PRESETS.find(p => p.id === id)?.label ?? mine()?.name ?? 'Custom';
  };

  const menu = () => {
    const [saved, changed, all] = [mine(), adjusted(), myMonitors()];
    return [
      ...(changed ? [{ value: 'update', label: `Save changes to "${changed.name}"` }] : []),
      { value: 'save', label: 'Save…' },
      ...(saved ? [{ value: 'delete', label: `Delete "${saved.name}"…` }] : []),
      { value: '__sep', label: '', separator: true },
      { value: 'import', label: 'Import…' },
      ...(saved ? [{ value: 'export', label: `Export "${saved.name}"` }] : []),
      ...(all.length > (saved ? 1 : 0) ? [{ value: 'export-all', label: 'Export all my monitors' }] : []),
    ];
  };

  const act = (value: string) => {
    const saved = mine(), changed = adjusted();
    if (value === 'save') setSaving(true);
    else if (value === 'update' && changed) {
      setStatus(saveMonitor(changed.name) ? `Updated "${changed.name}"` : NOT_KEPT);
    } else if (value === 'delete' && saved) {
      if (!confirm(`Delete the monitor "${saved.name}"?\n\nThis cannot be undone.`)) return;
      setStatus(deleteMonitor(saved.name) ? `Deleted "${saved.name}"` : NOT_KEPT);
    } else if (value === 'import') void importMonitors();
    else if (value === 'export' && saved) exportMonitors([saved]);
    else if (value === 'export-all') exportMonitors(myMonitors());
  };

  return (
    <Pane id="monitor-pane" label="Monitor" onResetSettings={() => { resetSettingsGroup('monitor'); applyDisplaySettings(); }}>
      <Show when={renderer() === 'webgl'}>
      <div class="slider-row monitor-row">
        <DropDownMenuButton label={label()} title={`Monitor: ${label()}`} size="sm"
          items={monitors()} onSelect={choose} />
        <DropDownMenuButton icon={<HiOutlineEllipsisVertical />} title="Save, import and export monitors"
          size="sm" items={menu()} onSelect={act} />
      </div>
      <Show when={saving()}>
        <SaveForm name={pickedMonitor()?.name ?? ''} done={() => setSaving(false)} />
      </Show>
      </Show>
      <Show when={!lcdSelected()}><PhosphorRow /></Show>
      <Show when={renderer() === 'webgl'}>
      <div class="slider-row">
        <span class="slider-label">Signal</span>
        <select id="signal-select" value={signalType()}
          title={SIGNALS.find(s => s.id === signalType())?.title}
          onChange={(e) => {
            const v = parseSignal((e.target as HTMLSelectElement).value);
            setSignalType(v);
            persistSetting('signal', v);
            applyScreenLook();
          }}>
          <For each={SIGNALS}>{(s) => <option value={s.id} title={s.title}>{s.label}</option>}</For>
        </select>
      </div>
      <LookSlider label="Noise" id="noise" value={noise} set={setNoise} />
      <Show when={signalType() !== 'rgb'}>
      <LookSlider label="Chroma noise" id="chroma-noise" value={chromaNoise} set={setChromaNoise} />
      </Show>
      <Show when={signalType() === 'composite' || signalType() === 'rf'}>
      <LookSlider label="Cross-talk" id="cross-talk" value={crossTalk} set={setCrossTalk} />
      </Show>
      <Show when={signalType() === 'rf'}>
      <LookSlider label="Ghosting" id="ghosting" value={ghosting} set={setGhosting} />
      <LookSlider label="Detuning" id="detune" value={detune} set={setDetune} />
      </Show>
      <Group name="Picture">
      <LookSlider label="Brightness" id="brightness" value={brightness} set={setBrightness} />
      <LookSlider label="Contrast" id="contrast" value={contrast} set={setContrast} />
      <LookSlider label="Saturation" id="saturation" value={saturation} set={setSaturation} />
      <LookSlider label="Gamma" id="gamma" value={gamma} set={setGamma}
        format={v => (2 ** (v / 50)).toFixed(2)} />
      <LookSlider label="Attr. grid" id="attr-grid" value={attrGrid} set={setAttrGrid} />
      </Group>
      <Show when={!lcdSelected()} fallback={<PanelGroup />}>
      <Group name="Tube">
      <LookSlider label="Light" id="light-output" value={lightOutput} set={setLightOutput} />
      <LookSlider label="White" id="white-point" value={whitePoint} set={setWhitePoint}
        format={v => `${v * 100}K`} />
      <LookSlider label="Grey glass" id="black-level" value={blackLevel} set={setBlackLevel} />
      <LookSlider label="Afterglow" id="persistence" value={persistence} set={setPersistence} />
      <div class="slider-row">
        <span class="slider-label">Shape</span>
        <select id="curvature-mode-select" value={curvatureMode()} onChange={(e) => {
          const v = Number((e.target as HTMLSelectElement).value);
          setCurvatureMode(v);
          persistSetting('curvature-mode', v);
          applyScreenLook();
        }}>
          <For each={TUBES}>{(t) => <option value={t.value}>{t.label}</option>}</For>
        </select>
      </div>
      <Show when={curvatureMode() !== TUBE_FLAT}>
      <LookSlider label="Curvature" id="curvature" value={curvature} set={setCurvature} />
      </Show>
      </Group>
      <Group name="Beam">
      <LookSlider label="Scanlines" id="scanlines" value={scanlines} set={setScanlines} />
      <LookSlider label="Softness" id="smoothing" value={smoothing} set={setSmoothing} />
      <LookSlider label="Glow" id="glow" value={glow} set={setGlow} />
      <LookSlider label="Misaligned" id="convergence" value={convergence} set={setConvergence} />
      <LookSlider label="Rolling bar" id="roll" value={roll} set={setRoll} />
      </Group>
      <Group name="Mask">
      <div class="slider-row">
        <span class="slider-label">Type</span>
        <select id="mask-type-select" value={maskType()} onChange={(e) => {
          const v = Number((e.target as HTMLSelectElement).value);
          setMaskType(v);
          persistSetting('mask-type', v);
          applyScreenLook();
        }}>
          <For each={MASKS}>{(m) => <option value={m.value}>{m.label}</option>}</For>
        </select>
      </div>
      <Show when={maskType() !== MASK_NONE}>
      <LookSlider label="Strength" id="mask-strength" value={maskStrength} set={setMaskStrength} />
      </Show>
      <Show when={isTubeMask(maskType())}>
      <LookSlider label="Dot pitch" id="mask-pitch" value={maskPitch} set={setMaskPitch}
        format={v => `${(v / 100).toFixed(2)}mm`} />
      </Show>
      <Show when={maskType() === MASK_APERTURE}>
      <div class="slider-row" title="The wires that hold an aperture grille steady: one on a small tube, two on a big one">
        <span class="slider-label">Wires</span>
        <select id="wire-count-select" value={wireCount()} onChange={(e) => {
          const v = Number((e.target as HTMLSelectElement).value);
          setWireCount(v);
          persistSetting('wire-count', v);
          applyScreenLook();
        }}>
          <option value={1}>One</option>
          <option value={2}>Two</option>
        </select>
      </div>
      <LookSlider label="Wire shadow" id="wires" value={wires} set={setWires} />
      </Show>
      </Group>
      </Show>
      </Show>
    </Pane>
  );
}
