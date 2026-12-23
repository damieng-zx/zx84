import { Show, For, Switch, Match } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import {
  scale, setScale, scalingMode, setScalingMode,
  borderSize, setBorderSize,
  renderer, webglAvailable, scanlineAccuracy, setScanlineAccuracy,
  frameBlend, setFrameBlend,
  persistSetting, resetSettingsGroup, setTextSetting,
} from '@/store/settings.ts';
import { machine, setStatus } from '@/shell/context.ts';
import { switchRenderer } from '@/shell/media.ts';
import { applyDisplaySettings, buildSettingsView, paletteInOrder } from '@/shell/settings.ts';
import { openFile } from '@/ui/file-picker.ts';
import { decodePaletteFile, PALETTE_EXTENSIONS } from '@/display/palette-file.ts';
import {
  addPalettes, clearPickedPalettes, deletePalette, myPalettes, paletteName, pickedPalette, pickPalette, type SavedPalette,
} from '@/store/palettes.ts';
import type { DisplayChoice, DisplayOption } from '@/machines/machine.ts';
import { machineCaps, machineDescriptor, machineScreen } from '@/state/machine-caps.ts';
import { SCALING_MODE_SAA5050 } from '@/display/scaling-modes.ts';

// Scaling algorithms and their native scale factors.
// The algorithm IS the scaler — it takes 1x source pixels and produces
// NxN output blocks directly.  Only algorithms matching the current
// display scale are shown in the dropdown.
const SCALING_ALGOS: { mode: number; label: string; nativeScale: number }[] = [
  { mode: 0,  label: 'None',            nativeScale: 0 },  // 0 = any scale
  { mode: 1,  label: 'HQ2x',            nativeScale: 2 },
  { mode: 2,  label: 'HQ3x',            nativeScale: 3 },
  { mode: 3,  label: 'HQ4x',            nativeScale: 4 },
  { mode: 4,  label: 'xBR-lv2',         nativeScale: 0 },  // any scale
  { mode: 5,  label: 'xBR-lv3',         nativeScale: 0 },  // any scale
  { mode: SCALING_MODE_SAA5050, label: 'SAA5050 rounding', nativeScale: 0 },  // any scale
];

const optionsOf = (choice: DisplayChoice): readonly DisplayOption[] =>
  typeof choice.options === 'function' ? choice.options() : choice.options;

/** The stored value, falling back to the first option when it names a choice
 *  this model does not offer (the Atari's stored tint on a PAL machine). */
function storedChoice(choice: DisplayChoice): string {
  const options = optionsOf(choice);
  const first = options[0]?.value ?? '';
  const current = buildSettingsView().get<string>(choice.setting, first);
  return options.some(o => o.value === current) ? current : first;
}

function DisplaySelect(props: { choice: DisplayChoice }) {
  const options = () => optionsOf(props.choice);
  const stored = () => storedChoice(props.choice);
  return (
    <select
      value={stored()}
      title={options().find(o => o.value === stored())?.title}
      onChange={(e) => {
        const v = (e.target as HTMLSelectElement).value;
        setTextSetting(props.choice.setting, v);
        applyDisplaySettings();
      }}
    >
      <For each={options()}>
        {(o) => <option value={o.value} title={o.title}>{o.label}</option>}
      </For>
    </select>
  );
}

/** Shown for a machine that has only the one set of colours. */
const STANDARD: DisplayOption = { value: 'standard', label: 'Standard' };
/** Entries that do something, and tell a loaded palette from a built-in map. */
const LOAD = 'load:', DELETE = 'delete:', MINE = 'my:';
const NOT_KEPT = 'Palette save failed: this browser is not storing settings';

async function loadPalettes(kind: string): Promise<void> {
  const files = await openFile({ id: 'zx84-palette', extensions: PALETTE_EXTENSIONS, multiple: true });
  if (!files?.length) return;
  // Read every file before keeping anything from the first.
  const palettes: SavedPalette[] = [];
  for (const file of files) {
    try {
      palettes.push({ name: paletteName(file.name), colors: decodePaletteFile(file.data) });
    } catch (err) {
      setStatus(`Load failed: ${file.name}: ${(err as Error).message}`);
      return;
    }
  }
  if (!addPalettes(palettes)) { setStatus(NOT_KEPT); return; }
  const last = palettes[palettes.length - 1].name;
  pickPalette(kind, last);
  applyDisplaySettings();
  setStatus(palettes.length > 1 ? `Loaded ${palettes.length} palettes`
    : paletteInOrder() ? `Loaded "${last}"` : `Loaded "${last}", matched by closest colour`);
}

/** The machine's own colour maps, then any palettes loaded from files, which
 *  every machine can show. */
function ColorMapSelect() {
  const kind = () => machineDescriptor().kind;
  const choice = () => machineCaps().colorMapChoice;
  const own = () => { const c = choice(); return c ? optionsOf(c) : [STANDARD]; };
  const mine = () => pickedPalette(kind());
  const current = () => {
    const [loaded, c] = [mine(), choice()];
    return loaded ? MINE + loaded.name : c ? storedChoice(c) : STANDARD.value;
  };

  const act = (select: HTMLSelectElement) => {
    const value = select.value, c = choice(), loaded = mine();
    // The two that are not choices leave the list on what is showing.
    if (value === LOAD || value === DELETE) select.value = current();
    if (value === LOAD) { void loadPalettes(kind()); return; }
    if (value === DELETE) {
      if (!loaded || !confirm(`Delete the palette "${loaded.name}"?\n\nThis cannot be undone.`)) return;
      setStatus(deletePalette(loaded.name) ? `Deleted "${loaded.name}"` : NOT_KEPT);
    } else if (value.startsWith(MINE)) {
      pickPalette(kind(), value.slice(MINE.length));
    } else {
      pickPalette(kind(), null);
      if (c) setTextSetting(c.setting, value);
    }
    applyDisplaySettings();
  };

  return (
    <select id="color-map-select" title={own().find(o => o.value === current())?.title}
      onChange={(e) => act(e.currentTarget)}>
      <For each={own()}>
        {(o) => <option value={o.value} title={o.title} selected={o.value === current()}>{o.label}</option>}
      </For>
      <Show when={myPalettes().length > 0}>
        <optgroup label="My palettes">
          <For each={myPalettes()}>
            {(p) => <option value={MINE + p.name} selected={MINE + p.name === current()}>{p.name}</option>}
          </For>
        </optgroup>
      </Show>
      <hr />
      <Show when={mine()}>{(p) => <option value={DELETE}>Delete "{p().name}"…</option>}</Show>
      <option value={LOAD} title="Load a palette from a .pal, .act or .vpl file">Load .pal…</option>
    </select>
  );
}

export function DisplayPane() {
  // Filter algorithms to those compatible with the current display scale
  const availableAlgos = () => SCALING_ALGOS.filter(
    a => a.nativeScale === 0 || a.nativeScale === scale()
  );

  return (
    <Pane id="display-pane" label="Display" onResetSettings={() => { resetSettingsGroup('display'); clearPickedPalettes(); applyDisplaySettings(); }}>
      <div id="display-controls">
        <label>
          Scale
          <select id="scale" value={scale()} onChange={(e) => {
            const v = Number((e.target as HTMLSelectElement).value);
            setScale(v);
            if (machine) machine.display!.setScale(v);
            persistSetting('scale', v);
            // Reset scaling algorithm if it doesn't match the new scale
            const cur = scalingMode();
            const algo = SCALING_ALGOS.find(a => a.mode === cur);
            if (algo && algo.nativeScale !== 0 && algo.nativeScale !== v) {
              setScalingMode(0);
              persistSetting('scaling-mode', 0);
              applyDisplaySettings();
            }
          }}>
            <option value="1">1x</option>
            <option value="2">2x</option>
            <option value="3">3x</option>
            <option value="4">4x</option>
            <option value="5">5x</option>
            <option value="6">6x</option>
          </select>
        </label>
        <label>
          Border
          <select id="border-size" value={borderSize()} onChange={(e) => {
            const v = Number((e.target as HTMLSelectElement).value) as 0 | 1 | 2;
            setBorderSize(v);
            if (machine) machine.setBorderSize(v);
            persistSetting('border-size', v);
            (e.target as HTMLSelectElement).blur();
          }}>
            <option value="2">Normal</option>
            <option value="1">Small</option>
            <option value="0">None</option>
          </select>
        </label>
      </div>
      <label class="slider-row">
        <span class="slider-label">Color map</span>
        <ColorMapSelect />
      </label>
      <Show when={machineScreen().aspectChoice}>
        {choice => (
          <label class="slider-row">
            <span class="slider-label">Aspect</span>
            <DisplaySelect choice={choice()} />
          </label>
        )}
      </Show>
      <Show when={machineCaps().accuracy}>
      <div class="slider-row">
        <span class="slider-label">Accuracy</span>
        <select value={scanlineAccuracy()} onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value as 'high' | 'mid' | 'low';
          setScanlineAccuracy(v);
          persistSetting('scanline-accuracy', v);
          applyDisplaySettings();   // machine re-reads its accuracy setting
        }}>
          <Switch fallback={<>
            <option value="high">High (per t-state)</option>
            <option value="mid">Mid (per scanline)</option>
            <option value="low">Low (per 8-scanlines/cell)</option>
          </>}>
            <Match when={machineCaps().accuracy === 'raster'}>
              <option value="high">High (per cycle)</option>
              <option value="mid">Mid (per scanline)</option>
              <option value="low">Low (per frame)</option>
            </Match>
            <Match when={machineCaps().accuracy === 'contention'}>
              <option value="high">High (ASIC memory slots)</option>
              <option value="low">Low (uncontended)</option>
            </Match>
            <Match when={machineCaps().accuracy === 'snow'}>
              <option value="high">High (video RAM snow)</option>
              <option value="low">Low (no snow)</option>
            </Match>
          </Switch>
        </select>
      </div>
      </Show>
      <div class="slider-row">
        <span class="slider-label">Frame blend</span>
        <select
          id="frame-blend-select"
          value={frameBlend() ? 'on' : 'off'}
          title={'Blend each frame with the one before, as a CRT and the eye do for pictures that flip between two frames'
            + (machineCaps().frameBlendHint ? ` (${machineCaps().frameBlendHint})` : '')}
          onChange={(e) => {
            const on = (e.target as HTMLSelectElement).value === 'on';
            setFrameBlend(on);
            persistSetting('frame-blend', on ? 'on' : 'off');
            applyDisplaySettings();
          }}
        >
          <option value="off">Off</option>
          <option value="on">On</option>
        </select>
      </div>
      <div class="slider-row">
        <span class="slider-label">Renderer</span>
        <select id="renderer-select" value={renderer()} onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value as 'webgl' | 'canvas';
          switchRenderer(v);
        }}>
          <option value="webgl" disabled={!webglAvailable()}>
            WebGL{webglAvailable() ? '' : ' (unavailable)'}
          </option>
          <option value="canvas">Canvas</option>
        </select>
      </div>
      <Show when={renderer() === 'webgl'}>
      <div class="slider-row">
        <span class="slider-label">Upscaler</span>
        <select id="scaling-mode-select" value={scalingMode()} onChange={(e) => {
          const v = Number((e.target as HTMLSelectElement).value);
          setScalingMode(v);
          persistSetting('scaling-mode', v);
          // Machines that supply the raw source for this upscaler need to know.
          applyDisplaySettings();
        }}>
          <For each={availableAlgos()}>
            {(a) => <option value={a.mode}>{a.label}</option>}
          </For>
        </select>
      </div>
      </Show>
    </Pane>
  );
}
