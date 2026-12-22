/**
 * Low-level primitives for skeuomorphic on-screen keyboards.
 *
 * A keyboard scene is a fixed design-coordinate canvas which scales as one
 * object with the emulator display. It deliberately knows nothing about rows,
 * equal-sized keys, legend slots, keyboard matrices, or input modes. Machine UI
 * code places arbitrary visual elements and interactive key regions on it.
 */

import { createMemo, For, Show, type JSX, type ParentProps } from 'solid-js';
import {
  CAP_PROFILES, clipPath, clipPoints, roundPoints, type CapProfileName,
} from './cap-shape.ts';
import { ShapedCap } from './ShapedCap.tsx';

export interface SceneBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface KeyboardSceneProps extends ParentProps {
  /** Canvas size in this keyboard's design coordinates. */
  width: number;
  height: number;
  /**
   * Size of one design coordinate at the reference 3× display scale.
   * Most keyboards use 1; faces traced in another native pitch can override it.
   */
  unit?: number;
  class?: string;
  classList?: Record<string, boolean | undefined>;
  /**
   * Class for the frame *around* the fixed-size scene. Faces paint their case
   * on a full-bleed `::before` of the scene itself rather than here — see the
   * `50cqw` backdrops in styles.css — so this is only for the rare thing that
   * has to clip or measure against the pane, like the MTX's badge step.
   */
  frameClass?: string;
  /**
   * Docked, fill the pane's width instead of stopping at the display-scale
   * size (still bounded by the viewport height). Floating always fills.
   */
  fill?: boolean;
  /**
   * Extra case around the keys, in design units, for the badge and trim the
   * machine carries there. The keys keep their own coordinates; `trim` is drawn
   * on the case with its origin at the case's own top-left corner.
   */
  surround?: {
    readonly top?: number; readonly right?: number; readonly bottom?: number; readonly trim: JSX.Element;
  };
  label: string;
}

interface SceneElementProps extends ParentProps {
  box: SceneBox;
  class?: string;
  ariaHidden?: boolean;
}

interface SceneKeyProps extends ParentProps {
  box: SceneBox;
  class?: string;
  pressed: boolean;
  label: string;
  /**
   * Optional CSS clip path for a non-rectangular hit region. Browsers apply the
   * clip to hit-testing as well as painting, so an L-shaped key cannot steal
   * pointer events from the neighbouring cap inside its bounding box.
   */
  hitClip?: string;
  /**
   * Draw the cap as a moulding: a shaded skirt with a dished face on top, which
   * holds the legends. The face's stylesheet gives the plastic as `--cap`.
   */
  sculpted?: CapProfileName;
  onDown(): void;
  onUp(): void;
}

function boxStyle(box: SceneBox): JSX.CSSProperties {
  const px = (n: number) => `calc(var(--keyboard-scene-px) * ${n})`;
  return {
    position: 'absolute',
    left: px(box.x),
    top: px(box.y),
    width: px(box.width),
    height: px(box.height),
  };
}

export function KeyboardScene(props: KeyboardSceneProps) {
  // Read once: a face writes its trim inline, so every read would build it again.
  const surround = createMemo(() => props.surround);
  const top = () => surround()?.top ?? 0;
  // The scale the display-scale setting asks for, and the largest the frame
  // can actually take. Docked, the scene takes the smaller of the two (or the
  // fit alone with `fill`); floating it takes the fit alone, so dragging the
  // pane scales the face up as well as
  // down (see `.pane--floating .keyboard-scene` in styles.css). `cqh` only
  // means anything inside a size container, which is what a floating frame is;
  // anywhere else it falls back to the viewport and never binds first.
  const width = () => props.width + (surround()?.right ?? 0);
  const height = () => props.height + top() + (surround()?.bottom ?? 0);
  const naturalPx = () => `calc(1px * var(--display-scale, 3) / 3 * ${props.unit ?? 1})`;
  const fitPx = () =>
    `min(calc(100cqw / ${width()}), calc(100cqh / ${height()}))`;
  return (
    <div class={`keyboard-scene-frame${props.frameClass ? ` ${props.frameClass}` : ''}`}>
      <div
        class={`keyboard-scene${props.fill ? ' keyboard-scene--fill' : ''}${props.class ? ` ${props.class}` : ''}`}
        classList={props.classList}
        style={{
          '--keyboard-scene-natural': naturalPx(),
          '--keyboard-scene-fit': fitPx(),
          '--keyboard-scene-width': `${width()}`,
          '--keyboard-scene-height': `${height()}`,
        }}
        role="group"
        aria-label={props.label}
      >
        <Show when={surround()} fallback={props.children}>
          {surround()?.trim}
          <div
            class="keyboard-scene__deck"
            style={boxStyle({ x: 0, y: top(), width: props.width, height: props.height })}
          >
            {props.children}
          </div>
        </Show>
      </div>
    </div>
  );
}

/**
 * The hole in the case that caps stick up through, with a bevelled lip. Boxes
 * may overlap: they are drawn as one opening.
 */
export function CaseOpening(props: { boxes: readonly SceneBox[] }) {
  return (
    <div class="case-opening" aria-hidden="true">
      <For each={props.boxes}>{(box) => <div style={boxStyle(box)} />}</For>
    </div>
  );
}

/** A freely positioned, non-interactive item such as a case legend or badge. */
export function SceneElement(props: SceneElementProps) {
  return (
    <div
      class={`keyboard-scene__item${props.class ? ` ${props.class}` : ''}`}
      style={boxStyle(props.box)}
      aria-hidden={props.ariaHidden ?? true}
    >
      {props.children}
    </div>
  );
}

/** A freely positioned interactive key. Visual content is supplied by the face. */
export function SceneKey(props: SceneKeyProps) {
  const outline = () =>
    props.hitClip && props.sculpted
      ? clipPath(roundPoints(clipPoints(props.hitClip, props.box), 3.5), props.box)
      : props.hitClip;
  const style = () => {
    const clip = outline();
    return { ...boxStyle(props.box), ...(clip ? { 'clip-path': clip } : {}) };
  };
  /** Where the dished face sits. A shaped cap's holds the legends alone, over a
   *  moulding drawn by ShapedCap. */
  const faceStyle = (name: CapProfileName): JSX.CSSProperties => {
    const profile = CAP_PROFILES[name];
    if (props.hitClip) return { inset: '0' };
    const px = (n: number) => `calc(var(--keyboard-scene-px) * ${n})`;
    return { inset: `${px(profile.top)} ${px(profile.right)} ${px(profile.bottom)} ${px(profile.left)}` };
  };
  /** The front of a cap that shows it, mitred to the corners of the face. */
  const frontStyle = (name: CapProfileName): JSX.CSSProperties | undefined => {
    if (props.hitClip || (name !== 'deep' && name !== 'fronted')) return undefined;
    const { left, right, bottom } = CAP_PROFILES[name];
    const px = (n: number) => `calc(var(--keyboard-scene-px) * ${n})`;
    const inner = (n: number) => `calc(100% - var(--keyboard-scene-px) * ${n})`;
    return {
      height: px(bottom + 2),
      'clip-path': `polygon(0 100%, ${px(left + 1.2)} 0, ${inner(right + 1.2)} 0, 100% 100%)`,
    };
  };
  return (
    <div
      class={`keyboard-scene__key${props.sculpted ? ' sculpted-cap' : ''}${props.sculpted && props.hitClip ? ' sculpted-cap--shaped' : ''}${props.class ? ` ${props.class}` : ''}`}
      classList={{ pressed: props.pressed }}
      style={style()}
      role="button"
      aria-pressed={props.pressed}
      aria-label={props.label}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        props.onDown();
      }}
      onPointerUp={props.onUp}
      onPointerCancel={props.onUp}
    >
      <Show when={props.sculpted} fallback={props.children}>
        {(name) => (
          <>
            <Show when={props.hitClip}>
              {(clip) => <ShapedCap box={props.box} outline={clipPoints(clip(), props.box)} profile={name()} />}
            </Show>
            <Show when={frontStyle(name())}>
              {(front) => <span class="sculpted-cap__front" style={front()} />}
            </Show>
            <span class="sculpted-cap__face" style={faceStyle(name())}>{props.children}</span>
          </>
        )}
      </Show>
    </div>
  );
}
