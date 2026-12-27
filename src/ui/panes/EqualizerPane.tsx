/**
 * Graphic equalizer: tone and stereo controls over the machine's own sound.
 *
 * Ported from envyplayer. Like the spectrum analyzer it sits below the keyboard
 * and can be dragged to a sidebar or floated.
 */

import { createMemo, For, type JSX } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { SliderRow } from '@/ui/components/Slider.tsx';
import {
  eqEnabled, setEqEnabled, eqPreamp, setEqPreamp, eqBands, setEqBands,
  eqSwap, setEqSwap, eqBalance, setEqBalance, eqCrossfeed, setEqCrossfeed, eqWidth, setEqWidth,
  persistSetting, resetSettingsGroup,
} from '@/store/settings.ts';
import { applyEqualizer } from '@/shell/settings.ts';
import { EQ_FREQUENCIES, EQ_RANGE, parseBands } from '@/equalizer.ts';
import { EQ_PRESETS, presetOf } from '@/ui/equalizer/presets.ts';

const signed = (v: number): string => v > 0 ? `+${v}` : `${v}`;

function save<T extends string | number>(key: string, set: (v: T) => void, value: T): void {
  set(value);
  persistSetting(key, value);
  applyEqualizer();
}

function saveFlag(key: string, set: (on: boolean) => void, on: boolean): void {
  set(on);
  persistSetting(key, on ? 'on' : 'off');
  applyEqualizer();
}

/** An upright slider with its gain above and its name below. */
function Fader(props: { label: string; name: string; value: number; onInput: (dB: number) => void }) {
  return (
    <label class="eq-fader">
      <span class="eq-gain">{signed(props.value)}</span>
      <input type="range" min={-EQ_RANGE} max={EQ_RANGE} step={1} value={props.value}
        aria-label={props.name} aria-valuetext={`${signed(props.value)} dB`}
        style={{ '--at': `${(props.value + EQ_RANGE) / (2 * EQ_RANGE)}` }}
        onInput={(e) => props.onInput(e.currentTarget.valueAsNumber)} />
      <span>{props.label}</span>
    </label>
  );
}

function Check(props: { checked: boolean; onChange: (on: boolean) => void; children: JSX.Element }) {
  return (
    <label class="eq-check">
      <input type="checkbox" checked={props.checked}
        onChange={(e) => props.onChange(e.currentTarget.checked)} />
      {props.children}
    </label>
  );
}

export function EqualizerPane() {
  const bands = createMemo(() => parseBands(eqBands()));
  const preset = createMemo(() => presetOf(bands()));

  const setBands = (gains: readonly number[]) => save('eq-bands', setEqBands, gains.join());
  /** Moving a slider while the equalizer is off is asking to hear it. */
  const wake = () => { if (!eqEnabled()) saveFlag('eq-enabled', setEqEnabled, true); };

  return (
    <Pane id="equalizer-panel" label="Equalizer" floatable reorderable
      onResetSettings={() => { resetSettingsGroup('equalizer'); applyEqualizer(); }}>
      <div class="eq-head">
        <Check checked={eqEnabled()} onChange={(on) => saveFlag('eq-enabled', setEqEnabled, on)}>On</Check>
        <select id="eq-preset-select" aria-label="Equalizer preset" onChange={(e) => {
          setBands(EQ_PRESETS[e.currentTarget.value]);
          wake();
        }}>
          <option value="" hidden selected={preset() === null}>Custom</option>
          <For each={Object.keys(EQ_PRESETS)}>{(name) => (
            <option value={name} selected={name === preset()}>{name}</option>
          )}</For>
        </select>
      </div>
      <div class="eq-faders" classList={{ 'eq-faders--off': !eqEnabled() }}>
        <Fader label="Pre" name="Preamp" value={eqPreamp()}
          onInput={(dB) => { save('eq-preamp', setEqPreamp, dB); wake(); }} />
        <For each={EQ_FREQUENCIES}>{(hz, i) => (
          <Fader label={hz < 1000 ? `${hz}` : `${hz / 1000}K`} name={`${hz} Hz`} value={bands()[i()]}
            onInput={(dB) => { setBands(bands().map((g, at) => at === i() ? dB : g)); wake(); }} />
        )}</For>
      </div>
      <details class="pane-details">
        <summary>
          <svg class="twisty" width="10" height="10" viewBox="0 0 10 10">
            <path d="M2,3 L8,3 L5,8 Z" fill="currentColor" />
          </svg>
          Stereo
        </summary>
        <div class="eq-stereo">
          <SliderRow label="Balance" id="eq-balance" min={-100} max={100} step={5} value={eqBalance}
            format={(v) => v === 0 ? 'Mid' : v < 0 ? `L ${-v}` : `R ${v}`}
            onInput={(v) => save('eq-balance', setEqBalance, v)} />
          <SliderRow label="Width" id="eq-width" min={0} max={200} step={5} value={eqWidth}
            format={(v) => v === 0 ? 'Mono' : `${v}%`}
            onInput={(v) => save('eq-width', setEqWidth, v)} />
          <SliderRow label="Crossfeed" id="eq-crossfeed" min={0} max={100} step={5} value={eqCrossfeed}
            format={(v) => v === 0 ? 'Off' : `${v}%`}
            onInput={(v) => save('eq-crossfeed', setEqCrossfeed, v)} />
          <Check checked={eqSwap()} onChange={(on) => saveFlag('eq-swap', setEqSwap, on)}>
            Swap left and right
          </Check>
        </div>
      </details>
    </Pane>
  );
}
