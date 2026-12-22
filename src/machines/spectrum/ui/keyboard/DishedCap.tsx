/** The moulding of one Spectrum+ / 128K keycap, drawn behind its legends. */

import { bootDishPath, bootPlatePath, dishPath, type BootShape } from './dish-shape.ts';

const DISH_FILL = 'zx-dish-fill';
const DISH_LIP = 'zx-dish-lip';

/** The shading every cap shares; one per keyboard. */
export function DishDefs() {
  return (
    <svg class="pk-dish-defs" aria-hidden="true">
      <defs>
        {/* Light from the top left catches the far side of the bowl. */}
        <linearGradient id={DISH_FILL} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="var(--dish-lit)" />
          <stop offset=".45" stop-color="var(--dish)" />
          <stop offset="1" stop-color="var(--dish-shade)" />
        </linearGradient>
        <linearGradient id={DISH_LIP} x1="0" y1="0" x2="0" y2="1">
          <stop offset=".25" stop-color="#fff" stop-opacity="0" />
          <stop offset="1" stop-color="#fff" stop-opacity=".42" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function DishedCap(props: { width: number; height: number; boot?: BootShape }) {
  const plate = () => (props.boot ? bootPlatePath(props.boot) : `M0 0H${props.width}V${props.height}H0Z`);
  const dish = () => (props.boot ? bootDishPath(props.boot) : dishPath(props.width));
  return (
    <svg class="pk-dish" viewBox={`0 0 ${props.width} ${props.height}`} aria-hidden="true">
      <path class="pk-dish__plate" d={plate()} />
      {/* The side of the raised lip, in shadow below it. */}
      <path class="pk-dish__side" d={dish()} transform="translate(1.1 1.9)" />
      <path class="pk-dish__bowl" d={dish()} fill={`url(#${DISH_FILL})`} />
      <path d={dish()} fill="none" stroke={`url(#${DISH_LIP})`} stroke-width=".7" />
    </svg>
  );
}
