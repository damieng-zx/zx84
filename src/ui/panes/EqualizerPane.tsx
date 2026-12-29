/**
 * Graphic equalizer: tone and stereo controls over the machine's own sound.
 *
 * The controls are ported from envyplayer; the look is a hi-fi component's, with the
 * faders running in a glass that shows the sound they are shaping. Like the spectrum
 * analyzer it sits below the keyboard, can be dragged to a sidebar or floated, and
 * draws only while it can be seen.
 */

import { createEffect, createMemo, For, onCleanup, type JSX } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { SliderRow } from '@/ui/components/Slider.tsx';
import { isFolded } from '@/ui/panes.ts';
import { machine } from '@/shell/context.ts';
import {
  eqEnabled, setEqEnabled, eqPreamp, setEqPreamp, eqBands, setEqBands,
  eqSwap, setEqSwap, eqBalance, setEqBalance, eqCrossfeed, setEqCrossfeed, eqWidth, setEqWidth,
  persistSetting, resetSettingsGroup,
} from '@/store/settings.ts';
import { applyEqualizer } from '@/shell/settings.ts';
import { EQ_FREQUENCIES, EQ_RANGE, parseBands, toneResponse } from '@/equalizer.ts';
import { bandRanges, type BandRange } from '@/ui/analyzer/bands.ts';
import { AudioTap } from '@/ui/analyzer/tap.ts';
import { EQ_PRESETS, presetOf } from '@/ui/equalizer/presets.ts';
import { SoundLevels, TRACE_FREQUENCIES } from '@/ui/equalizer/levels.ts';
import { GAIN_COLOR, SOUND_COLOR, TraceRenderer } from '@/ui/equalizer/trace.ts';

const PANE_ID = 'equalizer-panel';
/** Twice the analyzer's, as the lowest faders are only 32 Hz apart. */
const TRACE_FFT = 4096;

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

/** An upright slider with its gain above and its name below, in a column of the grid. */
function Fader(props: { column: number; label: string; name: string; value: number; onInput: (dB: number) => void }) {
  return (
    <label class="eq-fader" style={{ 'grid-column': props.column }}>
      <span class="eq-gain" classList={{ 'eq-gain--set': props.value !== 0 }}>{signed(props.value)}</span>
      <input type="range" min={-EQ_RANGE} max={EQ_RANGE} step={1} value={props.value}
        aria-label={props.name} aria-valuetext={`${signed(props.value)} dB`}
        onInput={(e) => props.onInput(e.currentTarget.valueAsNumber)} />
      <span class="eq-legend">{props.label}</span>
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
  let canvas!: HTMLCanvasElement;
  const bands = createMemo(() => parseBands(eqBands()));
  const preset = createMemo(() => presetOf(bands()));

  const setBands = (gains: readonly number[]) => save('eq-bands', setEqBands, gains.join());
  /** Moving a slider while the equalizer is off is asking to hear it. */
  const wake = () => { if (!eqEnabled()) saveFlag('eq-enabled', setEqEnabled, true); };

  /** Show the sound on the glass until the enclosing effect is next cleaned up. */
  function run(): void {
    const renderer = new TraceRenderer(canvas);
    const tap = new AudioTap(TRACE_FFT);
    const levels = new SoundLevels();
    const tone = createMemo(() => ({ enabled: eqEnabled(), preamp: eqPreamp(), bands: bands() }));

    let ranges: BandRange[] = [];
    let gains: number[] = [];
    let gainsFor: ReturnType<typeof tone> | null = null;
    let last = performance.now();

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const elapsed = Math.max(0, now - last) / 1000;
      last = now;
      const dpr = devicePixelRatio;
      renderer.resize(Math.round(canvas.clientWidth * dpr), Math.round(canvas.clientHeight * dpr));

      const moved = tap.follow(machine?.audioOutput ?? null);
      const rate = tap.sampleRate;
      if (moved && rate > 0) ranges = bandRanges(TRACE_FREQUENCIES, rate, TRACE_FFT);
      if (moved || gainsFor !== tone()) {
        gainsFor = tone();
        gains = toneResponse(gainsFor, TRACE_FREQUENCIES, rate || 48000);
      }
      levels.update(tap.read('mono'), ranges, gains, elapsed);
      renderer.draw(levels, dpr);
    };
    let rafId = requestAnimationFrame(frame);
    onCleanup(() => {
      cancelAnimationFrame(rafId);
      tap.detach();
    });
  }

  createEffect(() => { if (!isFolded(PANE_ID)) run(); });

  return (
    <Pane id={PANE_ID} label="Equalizer" floatable reorderable
      onResetSettings={() => { resetSettingsGroup('equalizer'); applyEqualizer(); }}>
      <div class="eq-face" style={{ '--sound': SOUND_COLOR, '--gain': GAIN_COLOR }}>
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
          <div class="eq-glass eq-glass--preamp" />
          <div class="eq-glass eq-glass--bands" />
          <canvas role="img" aria-label="The machine's sound across the bands" ref={canvas} />
          <div class="eq-scale" aria-hidden="true">
            <span>+{EQ_RANGE}</span><span>0</span><span>-{EQ_RANGE}</span>
          </div>
          <Fader column={1} label="Pre" name="Preamp" value={eqPreamp()}
            onInput={(dB) => { save('eq-preamp', setEqPreamp, dB); wake(); }} />
          <For each={EQ_FREQUENCIES}>{(hz, i) => (
            <Fader column={i() + 3} label={hz < 1000 ? `${hz}` : `${hz / 1000}K`} name={`${hz} Hz`} value={bands()[i()]}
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
      </div>
    </Pane>
  );
}
