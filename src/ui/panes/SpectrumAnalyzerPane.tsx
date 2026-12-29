/**
 * Spectrum analyzer: the machine's sound as a hi-fi's bar display.
 *
 * Ported from envyplayer. It sits below the keyboard, can be dragged to either
 * sidebar, and can be floated and resized. It only runs while it can be seen:
 * folded or hidden, nothing is tapped or drawn.
 */

import { createEffect, createMemo, createSignal, on, onCleanup, For, Show } from 'solid-js';
import { HiOutlineCog6Tooth } from 'solid-icons/hi';
import { Pane } from '@/ui/components/Pane.tsx';
import { SliderRow } from '@/ui/components/Slider.tsx';
import { isFolded } from '@/ui/panes.ts';
import type { AudioChannel } from '@/machines/machine.ts';
import { machine } from '@/shell/context.ts';
import {
  analyzerStyleId, setAnalyzerStyleId, analyzerChannels, setAnalyzerChannels,
  analyzerLabels, setAnalyzerLabels, analyzerPeaks, setAnalyzerPeaks,
  analyzerMirror, setAnalyzerMirror, analyzerGlow, setAnalyzerGlow,
  analyzerBoost, setAnalyzerBoost, analyzerGain, setAnalyzerGain,
  persistSetting, resetSettingsGroup,
} from '@/store/settings.ts';
import { bandLevels, bandRanges, BandMeter, type BandRange } from '@/ui/analyzer/bands.ts';
import { ANALYZER_STYLES, analyzerStyle, isMirrored, type AnalyzerStyle, type MirrorMode } from '@/ui/analyzer/styles.ts';
import { AnalyzerRenderer } from '@/ui/analyzer/renderer.ts';
import { channelModes, channelSources, resolveMode } from '@/ui/analyzer/channels.ts';
import { AudioTap } from '@/ui/analyzer/tap.ts';

const PANE_ID = 'analyzer-panel';
const NO_CHANNELS: readonly AudioChannel[] = [];

const ORDERS: { value: MirrorMode; label: string; stereoOnly?: boolean }[] = [
  { value: 'none', label: 'Low – High' },
  { value: 'left', label: 'High – Low – High', stereoOnly: true },
  { value: 'right', label: 'Low – High – Low', stereoOnly: true },
  { value: 'both', label: 'High – Low' },
];

export function SpectrumAnalyzerPane() {
  let canvas!: HTMLCanvasElement;
  const [showOptions, setShowOptions] = createSignal(false);
  /** The running machine's own channels, and the mode it can show of the one asked for. */
  const [machineChannels, setMachineChannels] = createSignal(NO_CHANNELS);
  const mode = createMemo(() => resolveMode(analyzerChannels(), machineChannels()));

  /** Run the display until the enclosing effect is next cleaned up. */
  function run(): void {
    const renderer = new AnalyzerRenderer(canvas);
    const tap = new AudioTap();
    const sources = createMemo(() => channelSources(mode(), machineChannels()));

    // The bars themselves: rebuilt only when their number changes, so moving a
    // slider does not drop them all to the floor.
    const bars = createMemo(() => {
      const style = analyzerStyle(analyzerStyleId());
      return {
        style,
        targets: new Float32Array(style.frequencies.length),
        channels: sources().map(s => ({ ...s, meter: new BandMeter(style.frequencies.length) })),
      };
    });
    const view = createMemo(() => ({
      style: bars().style, glow: analyzerGlow(), peaks: analyzerPeaks(), labels: analyzerLabels(),
    }));
    const channels = createMemo(() => bars().channels.map(
      c => ({ ...c, mirrored: isMirrored(analyzerMirror(), c.source) })));
    createEffect(() => { view(); channels(); renderer.invalidate(); });

    let ranges: BandRange[] = [];
    let rangesFor: AnalyzerStyle | null = null;
    let last = performance.now();
    let dpr = 0;

    const fit = () => {
      dpr = devicePixelRatio;
      renderer.resize(Math.round(canvas.clientWidth * dpr), Math.round(canvas.clientHeight * dpr));
    };
    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const elapsed = Math.max(0, now - last) * 60 / 1000;
      last = now;
      if (dpr !== devicePixelRatio) fit();   // browser zoom, or another monitor

      setMachineChannels(machine?.audioChannels ?? NO_CHANNELS);
      const split = mode() === 'chip' || mode() === 'all';
      machine?.splitAudioChannels(split);
      const { style, targets } = bars();
      const moved = tap.follow(machine?.audioMix ?? null, split ? machineChannels().length : 0, machine?.audioOutput ?? null);
      const live = tap.sampleRate > 0;
      if (live && (moved || rangesFor !== style)) {
        ranges = bandRanges(style.frequencies, tap.sampleRate);
        rangesFor = style;
      }
      for (const { source, meter } of channels()) {
        if (live) bandLevels(tap.read(source), ranges, style.frequencies, analyzerBoost(), analyzerGain(), targets);
        else targets.fill(0);
        meter.update(targets, elapsed);
      }
      renderer.draw(view(), channels());
    };
    let rafId = requestAnimationFrame(frame);
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);

    onCleanup(() => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      tap.detach();
      machine?.splitAudioChannels(false);
    });
  }

  createEffect(() => { if (!isFolded(PANE_ID)) run(); });

  // Only a stereo pair can mirror about its middle.
  createEffect(on(mode, (shown) => {
    if (shown !== 'stereo' && (analyzerMirror() === 'left' || analyzerMirror() === 'right')) {
      setAnalyzerMirror('none');
      persistSetting('analyzer-mirror', 'none');
    }
  }));

  const toggle = (label: string, key: string, get: () => boolean, set: (on: boolean) => void) => (
    <label>
      <input type="checkbox" checked={get()} onChange={(e) => {
        set(e.currentTarget.checked);
        persistSetting(key, e.currentTarget.checked ? 'on' : 'off');
      }} />
      {label}
    </label>
  );

  return (
    <Pane id={PANE_ID} label="Spectrum Analyzer" floatable reorderable
      onResetSettings={() => resetSettingsGroup('analyzer')}>
      <div class="analyzer-face" classList={{ 'analyzer-face--plain': !analyzerLabels() }}>
        <canvas ref={canvas} role="img" aria-label="Spectrum of the machine's sound" />
        <button class="analyzer-options-toggle" title="Analyzer options" aria-label="Analyzer options"
          aria-expanded={showOptions()} onClick={() => setShowOptions(!showOptions())}>
          <HiOutlineCog6Tooth />
        </button>
      </div>
      <Show when={showOptions()}>
        <div class="analyzer-options">
          <div class="slider-row">
            <span class="slider-label">Style</span>
            <select id="analyzer-style-select" onChange={(e) => {
              setAnalyzerStyleId(e.currentTarget.value);
              persistSetting('analyzer-style', e.currentTarget.value);
            }}>
              <For each={Object.entries(ANALYZER_STYLES)}>{([id, s]) => (
                <option value={id} selected={s === analyzerStyle(analyzerStyleId())}>{s.name}</option>
              )}</For>
            </select>
          </div>
          <div class="slider-row">
            <span class="slider-label">Channels</span>
            <select id="analyzer-channels-select" onChange={(e) => {
              setAnalyzerChannels(e.currentTarget.value);
              persistSetting('analyzer-channels', e.currentTarget.value);
            }}>
              <For each={channelModes(machineChannels())}>{(m) => (
                <option value={m.value} selected={m.value === mode()}>{m.label}</option>
              )}</For>
            </select>
          </div>
          <div class="slider-row">
            <span class="slider-label">Order</span>
            <select id="analyzer-mirror-select" onChange={(e) => {
              setAnalyzerMirror(e.currentTarget.value);
              persistSetting('analyzer-mirror', e.currentTarget.value);
            }}>
              <For each={ORDERS.filter(o => mode() === 'stereo' || !o.stereoOnly)}>{(o) => (
                <option value={o.value} selected={o.value === analyzerMirror()}>{o.label}</option>
              )}</For>
            </select>
          </div>
          <div class="analyzer-toggles">
            {toggle('Labels', 'analyzer-labels', analyzerLabels, setAnalyzerLabels)}
            {toggle('Peaks', 'analyzer-peaks', analyzerPeaks, setAnalyzerPeaks)}
          </div>
          <SliderRow label="Glow" id="analyzer-glow" min={0} max={100} value={analyzerGlow}
            format={(v) => v === 0 ? 'Off' : `${v}%`}
            onInput={(v) => { setAnalyzerGlow(v); persistSetting('analyzer-glow', v); }} />
          <SliderRow label="HF boost" id="analyzer-boost" min={0.2} max={2} step={0.1} value={analyzerBoost}
            format={(v) => v.toFixed(1)} valueText={(v) => `${v.toFixed(1)} dB per octave`}
            onInput={(v) => { setAnalyzerBoost(v); persistSetting('analyzer-boost', v); }} />
          <SliderRow label="Input gain" id="analyzer-gain" min={0.5} max={3} step={0.1} value={analyzerGain}
            format={(v) => `${v.toFixed(1)}×`}
            onInput={(v) => { setAnalyzerGain(v); persistSetting('analyzer-gain', v); }} />
        </div>
      </Show>
    </Pane>
  );
}
