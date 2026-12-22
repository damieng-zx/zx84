/**
 * ZX Spectrum + / 128K ("toastrack") on-screen keyboard.
 *
 * A full hard-key layout. Unlike the rubber 48K (legends printed on the bezel
 * around the keys), the + prints every legend *inside* the keycap, so the keys
 * are a flush grid of fixed-pitch caps — 1u is square (1u = key height) and the
 * command keys are sized in quarter-units:
 *
 *   row 1:  TRUE VIDEO  INV VIDEO   1 2 3 4 5 6 7 8 9 0           BREAK
 *   row 2:  DELETE  GRAPH   Q W E R T Y U I O P             ┐ L-shaped
 *   row 3:  EXTEND  EDIT    A S D F G H J K L          ENTER ┘
 *   row 4:  CAPS SHIFT  CAPS LOCK   Z X C V B N M  .   CAPS SHIFT
 *   row 5:  SYMBOL SHIFT  ; "  ← →   [SPACE]   ↑ ↓ ,   SYMBOL SHIFT
 *
 * Every legend on the toastrack is printed white. The dedicated keys are
 * CAPS/SYMBOL-SHIFT combos on the real matrix (DELETE = CAPS+0, ← = CAPS+5,
 * ; = SYM+O, …). The mode keys latch: CAPS/SYMBOL SHIFT are one-shots; EXTEND
 * MODE, GRAPH and CAPS LOCK hold until clicked again. ENTER is the L-shaped
 * Sinclair return key, one cap clipped to a "boot" outline.
 */

import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { currentModel } from '@/state/machine-state.ts';
import { machineDescriptor } from '@/state/machine-caps.ts';
import type { MachineModel } from '@/models.ts';
import {
  POS, CS, SS, Block, useKeyboard,
  type KeyboardController, type LatchMode,
} from './keyboard-common.tsx';
import { lettersFor, numbersFor } from './keyboard-common.tsx';
import { SinclairWordmark } from '@/machines/shared/ui/sinclair-lettering.tsx';
import { DishDefs, DishedCap } from './DishedCap.tsx';
import { PlusModelName } from './plus-model-name.tsx';
import { plus2KeepsRed, plus2KeyWidth, PLUS2_KEYWORDS, PLUS2_DEDICATED_SYMBOLS } from './plus2-legends.ts';
import {
  hardScene,
  placeHardRows,
  type HardFace,
  type PlacedHardKey,
} from './scene-geometry.ts';

type PVariant = 'num' | 'letter' | 'fn' | 'mod' | 'enter' | 'space' | 'sym' | 'arrow';

interface PKey {
  variant: PVariant;
  positions: [number, number][];
  w?: number;          // width units (1u = square); default 1
  latch?: LatchMode;   // sticky key (CAPS/SYMBOL SHIFT, EXTEND/GRAPH/CAPS LOCK)
  main?: string;       // big glyph (letter / digit / punctuation / arrow)
  red?: string;        // red symbol-shift token (letters/numbers)
  word?: string;       // white K-mode keyword (letters)
  green?: string;      // green extended keyword (letters)
  ess?: string;        // red extended+symbol-shift keyword (letters)
  color?: string; colorCss?: string; ext?: string; block?: number; // number keys
  label?: string;      // fn/mod/enter label (lines joined with '\n')
  redLabel?: boolean;  // colour the label red (SYMBOL SHIFT)
}

// ── Key builders ────────────────────────────────────────────────────────

/** Build a letter-keyfactory from a locale-specific legend map. */
function mkLetter(ltrs: Record<string, import('./keyboard-common.tsx').LetterLegend>) {
  return (g: string): PKey => ({ variant: 'letter', main: g, positions: [POS[g]], ...ltrs[g] });
}

/** Build a number-key factory from a locale-specific legend map. */
function mkNumber(nums: Record<string, import('./keyboard-common.tsx').NumberLegend>) {
  return (g: string): PKey => ({ variant: 'num', main: g, positions: [POS[g]], ...nums[g] });
}
const fn = (label: string, positions: [number, number][], w = 1, latch?: LatchMode): PKey =>
  ({ variant: 'fn', label, positions, w, latch });
const mod = (label: string, pos: [number, number], w: number, redLabel = false): PKey =>
  ({ variant: 'mod', label, positions: [pos], latch: 'oneshot', w, redLabel });
const sym = (g: string, positions: [number, number][]): PKey => ({ variant: 'sym', main: g, positions });
const arrow = (g: string, positions: [number, number][]): PKey => ({ variant: 'arrow', main: g, positions });

// +2 cursor-key glyph → chevron direction (the sparse face draws a CSS chevron).
const CHEV: Record<string, string> = { '←': 'left', '→': 'right', '↑': 'up', '↓': 'down' };

// The toastrack's cursor caps print a big open arrow, drawn pointing right.
const ARROW_ANGLE: Record<string, number> = { '←': 180, '→': 0, '↑': -90, '↓': 90 };

/** Words the toastrack shortens to fit its caps, as printed on a real one. */
const TOASTRACK_PRINT: Record<string, string> = {
  MAGENTA: 'MGNTA', RESTORE: 'RESTR', 'SCREEN $': 'SCRN$', INVERSE: 'INVERS',
  'STR $': 'STR$', 'CHR $': 'CHR$', 'VAL $': 'VAL$', 'INKEY $': 'INKEY$',
  'L PRINT': 'LPRINT', 'L LIST': 'LLIST',
};
const printed = (word: string | undefined) => (word ? TOASTRACK_PRINT[word] ?? word : undefined);

// The L-shaped ("boot") Sinclair ENTER is one scene key.
// Its measured hit region spans the stem in row 2 and the wider foot in row 3.
const ENTER: PKey = { variant: 'enter', label: 'ENTER', positions: [POS.ENTER], w: 1 };

// The ENTER outline in design units: the foot's width, the overall height, where
// the foot starts and how far in the stem is. The two faces differ only in pitch.
interface BootMetrics { Wf: number; H: number; footTop: number; N: number }
const BOOT_TOASTRACK: BootMetrics = { Wf: 82, H: 94, footTop: 48, N: 36 };
const BOOT_SPARSE: BootMetrics = { Wf: 83.75, H: 94, footTop: 48, N: 36.75 };

/** Build all five keyboard rows for a given locale. */
function buildRows(locale: import('@/machines/machine.ts').MachineLocale) {
  const ltrs = lettersFor(locale);
  const nums = numbersFor(locale);
  const letter = mkLetter(ltrs);
  const number = mkNumber(nums);

  const ROW1: PKey[] = [
    fn('TRUE\nVIDEO', [CS, POS['3']], 1),
    fn('INV\nVIDEO', [CS, POS['4']], 1),
    ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map(number),
    fn('BREAK', [CS, POS.SPACE], 1.5),
  ];

  const ROW2: PKey[] = [
    fn('DELETE', [CS, POS['0']], 1.5),
    fn('GRAPH', [CS, POS['9']], 1, 'hold'),
    ...['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'].map(letter),
    ENTER,
  ];

  const ROW3: PKey[] = [
    fn('EXTEND\nMODE', [CS, SS], 1.5, 'hold'),
    fn('EDIT', [CS, POS['1']], 1.25),
    ...['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'].map(letter),
  ];

  const ROW4: PKey[] = [
    mod('CAPS\nSHIFT', CS, 2.25),
    fn('CAPS\nLOCK', [CS, POS['2']], 1, 'hold'),
    ...['Z', 'X', 'C', 'V', 'B', 'N', 'M'].map(letter),
    sym('.', [SS, POS.M]),
    mod('CAPS\nSHIFT', CS, 2.25),
  ];

  const ROW5: PKey[] = [
    mod('SYMBOL\nSHIFT', SS, 1, true),
    sym(';', [SS, POS.O]),
    sym('"', [SS, POS.P]),
    arrow('←', [CS, POS['5']]),
    arrow('→', [CS, POS['8']]),
    { variant: 'space', positions: [POS.SPACE], w: 4.5 },
    arrow('↑', [CS, POS['7']]),
    arrow('↓', [CS, POS['6']]),
    sym(',', [SS, POS.N]),
    mod('SYMBOL\nSHIFT', SS, 1, true),
  ];

  return [ROW1, ROW2, ROW3, ROW4, ROW5];
}

function KeyBody(props: { k: PKey; sparse?: boolean }) {
  const k = props.k;
  // The white keyword the grey +2 keeps on this cap, if any (RUN/CODE/LOAD).
  const keyword = () => (k.main ? PLUS2_KEYWORDS[k.main] : undefined);
  // On the +2 the wide command keys print their label on one line, SYMBOL SHIFT
  // is abbreviated to SYM SHIFT.
  const labelText = () => {
    const l = k.label ?? '';
    // The toastrack does the same with CAPS SHIFT alone.
    if (!props.sparse) return l === 'CAPS\nSHIFT' ? 'CAPS SHIFT' : l;
    if (k.variant === 'mod' && l.startsWith('SYMBOL')) return 'SYMB\nSHIFT';
    if ((k.variant === 'mod' && l.startsWith('CAPS')) || l === 'EXTEND\nMODE') return l.replace('\n', ' ');
    return l;
  };
  return (
    <>
      {/* The toastrack prints everything white. The two extended keywords are
          on the flat of the cap, above the dish; in it are the keyword and the
          symbol-shift token, or on a digit the block graphic and the token,
          over the main glyph. O/P/N/M have no token: theirs (; " , .) have
          their own keys. */}
      <Show when={(k.variant === 'num' || k.variant === 'letter') && !props.sparse}>
        <span class="pk-leg pk-leg--1">{printed(k.color ?? k.green)}</span>
        <span class="pk-leg pk-leg--2">{printed(k.ext ?? k.ess)}</span>
        <Show
          when={k.variant === 'num'}
          fallback={<>
            <span class="pk-leg pk-leg--3">{printed(k.word)}</span>
            <Show when={k.red && !PLUS2_DEDICATED_SYMBOLS.has(k.red)}>
              <span class="pk-leg pk-leg--4" classList={{ 'pk-leg--symbol': !/[A-Z]/.test(k.red!) }}>{k.red}</span>
            </Show>
          </>}
        >
          <Show when={k.block}>{(n) => <Block n={n()} class="pk-block-inline" />}</Show>
          <span class="pk-leg pk-leg--token">{k.red}</span>
        </Show>
        <span class="pk-leg pk-leg--main">{k.main === '0' ? '\u00d8' : k.main}</span>
      </Show>

      {/* Sparse grey +2 legends: the symbol-shift token (and any surviving
          keyword — RUN/CODE/LOAD) sit white, italic and centred above the main
          glyph, matching the bare +2 caps. */}
      <Show when={k.variant === 'num' && props.sparse}>
        <span class="pk2-top"><span class="pk2-sym">{k.red}</span></span>
        <span class="pk-main">{k.main}</span>
      </Show>

      <Show when={k.variant === 'letter' && props.sparse}>
        <span class="pk2-top">
          <Show when={plus2KeepsRed(k.red)}><span class="pk2-sym">{k.red}</span></Show>
          <Show when={keyword()}><span class="pk2-word">{keyword()}</span></Show>
        </span>
        <span class="pk-main">{k.main}</span>
      </Show>

      <Show when={k.variant === 'sym'}>
        <span class="pk-glyph" classList={{ 'pk-glyph--quote': k.main === '"' }}>{k.main}</span>
      </Show>

      {/* Toastrack cursor keys: big white outline arrows. */}
      <Show when={k.variant === 'arrow' && !props.sparse}>
        <svg class="pk-arrow" viewBox="-10 -10 20 20" aria-hidden="true">
          <path d="M-9 -3.2H1V-7L9 0L1 7V3.2H-9Z" transform={`rotate(${ARROW_ANGLE[k.main ?? ''] ?? 0})`} />
        </svg>
      </Show>

      {/* +2 cursor keys are chevrons, not full arrows. */}
      <Show when={k.variant === 'arrow' && props.sparse}>
        <span class="pk-glyph"><i class={`pk2-chev pk2-chev--${CHEV[k.main ?? '']}`} /></span>
      </Show>

      <Show when={k.variant === 'fn' || k.variant === 'mod'}>
        <span class="pk-label">
          <For each={labelText().split('\n')}>{(line) => <span>{line}</span>}</For>
        </span>
      </Show>
    </>
  );
}

function PCell(props: { placed: PlacedHardKey<PKey>; kbd: KeyboardController; sparse?: boolean }) {
  const k = props.placed.key;
  const pressed = () => props.kbd.isDown(k.positions);
  const boot = () => (props.sparse ? BOOT_SPARSE : BOOT_TOASTRACK);
  const hitClip = () => {
    if (k.variant !== 'enter') return undefined;
    const m = boot();
    const notchX = m.N / m.Wf * 100;
    const footY = m.footTop / m.H * 100;
    return `polygon(${notchX}% 0, 100% 0, 100% 100%, 0 100%, 0 ${footY}%, ${notchX}% ${footY}%)`;
  };
  return (
    <SceneKey
      box={props.placed.cap}
      sculpted={props.sparse ? 'low' : undefined}
      class={`pk-key pk-key--${k.variant}${k.redLabel ? ' pk-key--red' : ''}${props.sparse ? '' : ' pk-key--dished'}`}
      pressed={pressed()}
      label={(k.label ?? k.main ?? (k.variant === 'space' ? 'SPACE' : '')).replace('\n', ' ')}
      hitClip={hitClip()}
      onDown={() => props.kbd.onDown(k.positions, k.latch)}
      onUp={() => props.kbd.onUp(k.positions, k.latch)}
    >
      <Show when={!props.sparse}>
        <DishedCap
          width={props.placed.cap.width}
          height={props.placed.cap.height}
          boot={k.variant === 'enter' ? {
            width: boot().Wf, height: boot().H, footTop: boot().footTop, stem: boot().N,
          } : undefined}
        />
      </Show>
      <Show when={k.variant === 'enter'} fallback={<KeyBody k={k} sparse={props.sparse} />}>
        <span class="pk-enter-label">{k.label}</span>
      </Show>
    </SceneKey>
  );
}

/** "ZX Spectrum" and its number, in scene units: 4.5 keys wide on the case. */
const PLUS_NAME_WIDTH = 222;

/** The name on Sinclair's and Amstrad's cases. The clones share the face, not the name. */
const BADGES: Partial<Record<MachineModel, 'toastrack' | { plus: string }>> = {
  zx128k: 'toastrack',
  zx128kplus2: { plus: '2' },
  // The +2A is only called that on the label underneath.
  zx128kplus2a: { plus: '2' },
  zx128kplus3: { plus: '3' },
};

/**
 * The hard-key + / 128K keyboard. With `sparse` it renders the stripped-down
 * +2 face (see plus2-legends); `amstrad` darkens the case to the near-black
 * +2A/+3 colours.
 */
export function KeyboardPlus(props: { sparse?: boolean; amstrad?: boolean }) {
  const kbd = useKeyboard();
  const locale = () => machineDescriptor().locale;
  const rows = () => buildRows(locale());
  const face = (): HardFace => props.sparse ? 'sparse' : 'toastrack';
  const metrics = () => hardScene(face());
  const widthOf = (key: PKey) =>
    props.sparse ? plus2KeyWidth(key.variant, key.label, key.w ?? 1) : (key.w ?? 1);
  const keys = () => placeHardRows(rows(), face(), widthOf);
  const nameX = () => metrics().width - 14 - PLUS_NAME_WIDTH;
  const surround = () => {
    const badge = BADGES[currentModel()];
    if (!badge) return undefined;
    if (badge !== 'toastrack') {
      return {
        top: 44,
        trim: (
          <>
            <SceneElement box={{ x: 14, y: 6, width: 177, height: 26 }} class="case-badge">
              <SinclairWordmark colour="#d2372c" />
            </SceneElement>
            <SceneElement box={{ x: nameX() - 119, y: 6, width: 64, height: 26 }} class="case-badge">
              <b class="plus-memory">128K</b>
            </SceneElement>
            <SceneElement box={{ x: nameX(), y: 6, width: PLUS_NAME_WIDTH, height: 26 }} class="case-badge">
              <PlusModelName figure={badge.plus} />
            </SceneElement>
            {/* A groove under each end of the line, and the power lamp between. */}
            <SceneElement box={{ x: 14, y: 35.5, width: nameX() - 69, height: 1.6 }} class="plus-groove" />
            <SceneElement box={{ x: nameX() - 34, y: 34, width: 13, height: 4.4 }} class="plus-lamp" />
            <SceneElement box={{ x: nameX(), y: 35.5, width: PLUS_NAME_WIDTH, height: 1.6 }} class="plus-groove" />
          </>
        ),
      };
    }
    // Right of the 128's keys the case runs on, grooved in line with their rows
    // and with "128K" and the stripes beside the last of them, up to the finned
    // heatsink that makes up its whole right-hand side.
    const right = metrics().width;
    return {
      top: 44,
      right: 166,
      trim: (
        <>
          <SceneElement box={{ x: 14, y: 6, width: 160, height: 22 }} class="case-badge toastrack-badge">
            <SinclairWordmark colour="#d63a2c" />
          </SceneElement>
          <SceneElement box={{ x: 13, y: 30, width: 160, height: 11 }} class="case-badge toastrack-badge">
            <span>ZX Spectrum+</span>
          </SceneElement>
          <For each={[1, 2, 3, 4]}>
            {(row) => (
              <SceneElement box={{ x: right + 3, y: 44 + 1 + row * 48, width: 87, height: 1.2 }} class="toastrack-groove" />
            )}
          </For>
          <SceneElement box={{ x: 0, y: 0, width: right + 166, height: metrics().height + 44 }} class="toastrack-heatsink" />
          <SceneElement
            box={{ x: right + 6, y: 252, width: 84, height: 24 }}
            class="case-badge toastrack-badge toastrack-badge--end"
          >
            <b>128K</b><i />
          </SceneElement>
        </>
      ),
    };
  };
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={metrics().width}
        height={metrics().height}
        unit={metrics().unit}
        class="kbd-plus"
        classList={{ 'kbd-plus--grey2': props.sparse, 'kbd-plus--amstrad': props.amstrad }}
        surround={surround()}
        label="ZX Spectrum hard-key keyboard"
      >
        <Show when={!props.sparse}><DishDefs /></Show>
        <CaseOpening boxes={[{ x: 3, y: 2, width: metrics().width - 6, height: metrics().height - 4 }]} />
        <For each={keys()}>
          {(placed) => <PCell placed={placed} kbd={kbd} sparse={props.sparse} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
