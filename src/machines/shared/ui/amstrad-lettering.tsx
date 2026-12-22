/**
 * Amstrad's name in its tall, close-set capitals, as on the CPC and PCW cases,
 * proportioned from photographs: 3.8 times as wide as it is high.
 */

/** Drop into an SVG: `width` sets the size, `x` and `baseline` the place. */
export function AmstradName(props: { x: number; baseline: number; width: number; colour: string }) {
  return (
    <text
      x={props.x}
      y={props.baseline}
      fill={props.colour}
      font-family="Impact, Haettenschweiler, 'Arial Narrow', sans-serif"
      font-size={`${props.width / 3.8 / 0.79}`}
      textLength={props.width}
      lengthAdjust="spacingAndGlyphs"
    >
      AMSTRAD
    </text>
  );
}
