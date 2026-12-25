import { Show, For, Switch, Match } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import {
  scale, setScale, scalingMode, setScalingMode,
  borderSize, setBorderSize,
  renderer, webglAvailable, scanlineAccuracy, setScanlineAccuracy,
  frameBlend, setFrameBlend,
  persistSetting, resetSettingsGroup, setTextSetting,
} from '@/store/settings.ts';
import { machine } from '@/shell/context.ts';
import { switchRenderer } from '@/shell/media.ts';
import { applyDisplaySettings, buildSettingsView } from '@/shell/settings.ts';
import type { DisplayChoice } from '@/machines/machine.ts';
import { machineCaps, machineScreen } from '@/state/machine-caps.ts';
import { SCALING_MODE_SAA5050 } from '@/display/scaling-modes.ts';

// The upscalers. Each takes the 1x source pixels and works at any display scale.
const SCALING_ALGOS: { mode: number; label: string }[] = [
  { mode: 0, label: 'None' },
  { mode: 4, label: 'xBR-lv2' },
  { mode: 5, label: 'xBR-lv3' },
  { mode: SCALING_MODE_SAA5050, label: 'SAA5050 rounding' },
];

function DisplaySelect(props: { choice: DisplayChoice }) {
  const options = () => {
    const opts = props.choice.options;
    return typeof opts === 'function' ? opts() : opts;
  };
  // The stored value, falling back to the first option when it names a choice
  // this model does not offer (the Atari's stored tint on a PAL machine).
  const stored = () => {
    const view = buildSettingsView();
    const key = props.choice.setting;
    const current = view.get<string>(key, options()[0]?.value ?? '');
    return options().some(o => o.value === current) ? current : options()[0]?.value ?? '';
  };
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

export function DisplayPane() {
  return (
    <Pane id="display-pane" label="Display" onResetSettings={() => { resetSettingsGroup('display'); applyDisplaySettings(); }}>
      <div id="display-controls">
        <label>
          Scale
          <select id="scale" value={scale()} onChange={(e) => {
            const v = Number((e.target as HTMLSelectElement).value);
            setScale(v);
            if (machine) machine.display!.setScale(v);
            persistSetting('scale', v);
          }}>
            <option value="1">1x</option>
            <option value="2">2x</option>
            <option value="3">3x</option>
            <option value="4">4x</option>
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
      <Show when={machineCaps().colorMapChoice}>
        {choice => (
          <label class="slider-row">
            <span class="slider-label">Color map</span>
            <DisplaySelect choice={choice()} />
          </label>
        )}
      </Show>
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
          if (machine) machine.display!.setScalingMode(v);
          persistSetting('scaling-mode', v);
          // Machines that supply the raw source for this upscaler need to know.
          applyDisplaySettings();
        }}>
          <For each={SCALING_ALGOS}>
            {(a) => <option value={a.mode}>{a.label}</option>}
          </For>
        </select>
      </div>
      </Show>
    </Pane>
  );
}
