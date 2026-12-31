/**
 * The Atari 2600's switch panel, in place of the keyboard it has not got. Drawn
 * from a photograph of the six-switch console (Evan-Amos, Wikimedia Commons,
 * "Atari-2600-Six-Switch-Console-01"): a black panel in two orange lines, with
 * six chrome levers either side of the cartridge.
 *
 * Power, TV type and the two difficulty levers stay where they are put; game
 * select and game reset are pressed down and spring back. The levers are
 * settings, so they stay as they were for the next cartridge.
 */

import './keyboard.css';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { activeAtari2600 } from '@/machines/atari2600/ui/active.ts';
import { resetMachine } from '@/shell/lifecycle.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import { cartridgeName } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';
import { Lettering } from './lettering.tsx';
import {
  CARTRIDGE_BOX, LEVER_THROW, legendsOf, PANEL_BOX, PANEL_SCENE, SLOT, SWITCHES, switchBox, TITLE,
  type PanelSwitchId, type PlacedSwitch,
} from './panel-geometry.ts';

const HINTS: Readonly<Record<PanelSwitchId, string>> = {
  power: 'Power: switches the console off and on',
  color: 'TV type',
  leftA: 'Left difficulty',
  rightA: 'Right difficulty',
  select: 'Game select (host key 1)',
  reset: 'Game reset (host key 2)',
};

/** Everything printed on the panel, and the cartridge's opening. */
function Printing() {
  return (
    <svg class="a2600-print" viewBox={`0 0 ${PANEL_BOX.width} ${PANEL_BOX.height}`} aria-hidden="true">
      <rect class="a2600-opening" x={CARTRIDGE_BOX.x} y={CARTRIDGE_BOX.y} width={CARTRIDGE_BOX.width} height={CARTRIDGE_BOX.height} rx="10" />
      <Show
        when={cartridgeName()}
        fallback={<path class="a2600-opening__deep" d="M232 94V53a6 6 0 0 1 6-6h138a6 6 0 0 1 6 6v41z" />}
      >
        {/* The top of a cartridge, with its label along the edge. */}
        <rect class="a2600-cart" x="228" y="43" width="158" height="43" rx="3" />
        <rect class="a2600-cart__label" x="238" y="53" width="138" height="23" rx="1" />
      </Show>
      <g class="a2600-title"><Lettering text={TITLE.text} x={TITLE.x} y={TITLE.y} size={8.7} weight={2.6} /></g>
      <For each={SWITCHES}>
        {(item) => (
          <g class={item.id === 'power' ? 'a2600-legend a2600-legend--power' : 'a2600-legend'}>
            <For each={legendsOf(item)}>
              {(legend) => <Lettering text={legend.text} x={legend.x} y={legend.y} anchor={legend.anchor} size={5.8} />}
            </For>
            <Show when={item.ends === null}><Arrow x={item.x + 18} /></Show>
          </g>
        )}
      </For>
    </svg>
  );
}

/** The arrow beside a switch that springs back: bars that shorten to a point. */
function Arrow(props: { x: number }) {
  return (
    <g transform={`translate(${props.x} 48)`}>
      <For each={[0, 1, 2, 3, 4]}>
        {(bar) => <rect x={-2.6} y={bar * 3.4} width={5.2} height={0.9 + bar * 0.45} fill="currentColor" />}
      </For>
      <path d="M-2.6 17.6h5.2v3.4h.9l-3.5 8l-3.5-8h.9z" fill="currentColor" />
    </g>
  );
}

/** A chrome lever in its slot, seen from above. */
function Lever(props: { up: boolean }) {
  const middle = SLOT.height / 2 + 3;
  const tip = () => middle + (props.up ? -LEVER_THROW : LEVER_THROW);
  return (
    <svg class="a2600-lever" viewBox={`0 0 30 ${SLOT.height + 6}`} aria-hidden="true">
      <rect class="a2600-slot" x={(30 - SLOT.width) / 2} y="3" width={SLOT.width} height={SLOT.height} rx={SLOT.width / 2} />
      <line class="a2600-lever__shade" x1="15" y1={middle} x2="15" y2={tip()} />
      <line class="a2600-lever__stem" x1="15" y1={middle} x2="15" y2={tip()} />
      <line class="a2600-lever__glint" x1="13.4" y1={middle} x2="13.4" y2={tip()} />
      <circle class="a2600-lever__tip" cx="15" cy={tip()} r="6" />
    </svg>
  );
}

export function SwitchPane() {
  /** The buttons the console has pressed, from here or the host's keys. */
  const [select, setSelect] = createSignal(false);
  const [reset, setReset] = createSignal(false);
  const [powerOff, setPowerOff] = createSignal(false);
  /** Buttons held under the pointer. */
  const held = new Set<'select' | 'reset'>();

  const hold = (which: 'select' | 'reset', down: boolean) => {
    if (down) held.add(which);
    else if (!held.delete(which)) return;
    activeAtari2600()?.controls.setSwitch(which, down);
  };
  const flip = (key: string, on: boolean) => {
    settings.setFlagSetting(key, on);
    applyDisplaySettings();
  };

  const isUp = (id: PanelSwitchId): boolean => {
    switch (id) {
      case 'power': return !powerOff();
      case 'color': return !settings.atari2600Bw();
      case 'leftA': return settings.atari2600LeftA();
      case 'rightA': return settings.atari2600RightA();
      case 'select': return !select();
      case 'reset': return !reset();
    }
  };
  const onDown = (id: PanelSwitchId) => {
    switch (id) {
      case 'power': setPowerOff(true); break;
      case 'color': flip('atari2600-bw', !settings.atari2600Bw()); break;
      case 'leftA': flip('atari2600-left-a', !settings.atari2600LeftA()); break;
      case 'rightA': flip('atari2600-right-a', !settings.atari2600RightA()); break;
      case 'select': case 'reset': hold(id, true); break;
    }
  };
  const onUp = (id: PanelSwitchId) => {
    if (id === 'select' || id === 'reset') hold(id, false);
    else if (id === 'power' && powerOff()) { setPowerOff(false); resetMachine(); }
  };
  const label = (item: PlacedSwitch): string =>
    item.ends === null ? HINTS[item.id] : `${HINTS[item.id]}: ${item.ends[isUp(item.id) ? 0 : 1].replace('\u00B7', '/')}`;

  // Per-frame poll, so the host's keys move the levers too.
  onMount(() => {
    let raf = 0;
    const tick = () => {
      const controls = activeAtari2600()?.controls;
      setSelect(controls?.isOn('select') ?? false);
      setReset(controls?.isOn('reset') ?? false);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    onCleanup(() => {
      cancelAnimationFrame(raf);
      for (const which of [...held]) hold(which, false);
    });
  });

  return (
    <Pane id="keyboard-panel" label="Switches" floatable>
      <KeyboardScene width={PANEL_SCENE.width} height={PANEL_SCENE.height} class="a2600-panel" label="Atari 2600 switches">
        <SceneElement box={PANEL_BOX} class="a2600-face"><Printing /></SceneElement>
        <For each={SWITCHES}>
          {(item) => (
            <SceneKey
              box={switchBox(item)}
              class="a2600-switch"
              pressed={!isUp(item.id)}
              label={label(item)}
              onDown={() => onDown(item.id)}
              onUp={() => onUp(item.id)}
            >
              <Lever up={isUp(item.id)} />
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
