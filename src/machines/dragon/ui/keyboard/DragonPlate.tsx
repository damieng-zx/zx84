/**
 * The Dragon's nameplate, traced from photographs (Wikimedia Commons, "Dragon
 * 32 top view" and "Dragon 64"): the ribbon dragon in red, and the name in
 * wide black capitals. The 32's run through a rainbow on black; the 64's are
 * six flat colours on slate blue, tight up against a smaller dragon.
 */

import { createUniqueId, For, Show } from 'solid-js';

/** The units the plate is drawn in. */
const DRAWN = { width: 340, height: 32 } as const;
/** Its size on the case: nine key pitches long, measured square-on. */
export const DRAGON_PLATE = { width: 361, height: 34 } as const;

/** The ribbon's centre line: tongue and head, the bend of the neck, the back,
 *  and the hind leg. */
const RIBBON = 'H378C424 320 440 352 416 380L384 416C352 452 372 487 414 487H956'
  + 'C1014 487 1036 526 1004 558L950 612';

/** The wing and the foreleg, each in the ribbon's three stripes. */
const WING = 'M537 430L685 280Q727 238 795 238H1052L1022 272H790Q742 272 715 299L588 430Z'
  + 'M606 430L727 308Q753 283 790 283H1010L1003 292H794Q758 292 736 314L624 430Z'
  + 'M642 430L758 313Q770 301 788 301H990L932 368H752L692 430Z';
const FORELEG = 'M424 541H462L420 596H370ZM478 541H502L460 596H438ZM520 541H575L527 596H475Z';

const RED = '#e0221d';

/** The dragon, in the pixels of the photograph; `paper` is what lies under it. */
function Dragon(props: { paper: string; transform: string }) {
  const clip = createUniqueId();
  return (
    <g transform={props.transform} fill={RED}>
      <clipPath id={clip}><path d="M172 273L236 368V596H1200V200H172Z" /></clipPath>
      <g fill="none" stroke-linejoin="round" clip-path={`url(#${clip})`}>
        <path d={`M150 320${RIBBON}`} stroke={RED} stroke-width="95" />
        <path d={`M150 320${RIBBON}`} stroke={props.paper} stroke-width="33" />
        <path d={`M150 320${RIBBON}`} stroke={RED} stroke-width="11" />
      </g>
      {/* The tongue's barb, and the eye over the brow. */}
      <path d="M105 318L165 302L172 314.5H186V325.5H172L166 337Z" />
      <path d="M343 237L386 276H300Z" />
      <path d="M343 252L368 273L343 291L317 273Z" fill={props.paper} />
      <path d={WING + FORELEG} />
    </g>
  );
}

/** The name's letters, in the pixels of the photograph: capitals from 308 down
 *  to 489, each where it stands on the 32's plate. */
const LETTERS = {
  D: 'M-99 308H40C120 308 162 345 162 396C162 455 115 489 35 489H-99ZM-17 348V449H22C60 449 80 432 80 397C80 362 60 348 25 348Z',
  R: 'M183 308H345C400 308 430 325 430 357C430 382 412 398 383 405C410 412 418 425 418 450V489H337V455C337 435 330 427 305 427H262V489H183ZM262 348V388H322C345 388 352 380 352 368C352 354 343 348 322 348Z',
  A: 'M442 489L552 308H636L722 489H640L627 462H541L526 489ZM591 372L560 424H611Z',
  G: 'M716 400C716 340 770 303 855 303C930 303 975 330 983 372H904C895 354 880 346 858 346C820 346 799 365 799 400C799 435 820 453 858 453C888 453 905 445 912 431H875V391H986V489H928L921 474C900 489 870 496 838 496C765 496 716 460 716 400Z',
  O: 'M1008 400C1008 340 1065 303 1148 303C1232 303 1288 340 1288 400C1288 460 1232 496 1148 496C1065 496 1008 460 1008 400ZM1086 400C1086 436 1110 452 1148 452C1186 452 1210 436 1210 400C1210 364 1186 346 1148 346C1110 346 1086 364 1086 400Z',
  N: 'M1308 308H1392L1476 407V308H1556V489H1472L1388 392V489H1308Z',
} as const;

const THIRTY_TWO = 'M1627 372C1632 332 1675 306 1732 306C1800 306 1838 328 1838 355C1838 375 1825 386 1808 393'
  + 'C1832 400 1843 415 1843 436C1843 470 1800 493 1730 493C1660 493 1622 470 1619 420H1692C1694 440 1706 452 1730 452'
  + 'C1750 452 1762 445 1762 433C1762 418 1748 412 1725 412H1708V378H1725C1750 378 1763 373 1763 361C1763 352 1750 347 1732 347'
  + 'C1714 347 1700 356 1697 372Z'
  + 'M1849 387C1850 335 1895 306 1963 306C2030 306 2070 330 2070 365C2070 400 2040 415 2005 428L1955 447H2070V489H1845'
  + 'C1848 450 1880 430 1925 410C1970 392 1993 385 1993 370C1993 356 1982 347 1962 347C1935 347 1922 362 1922 387Z';

/** The 64's figures, from its own plate, on the same cap height. */
const SIXTY_FOUR = 'M225 360H148C145 350 136 345 118 345C92 345 82 360 80 384C93 372 112 366 138 366C195 366 225 390 225 427'
  + 'C225 468 185 493 115 493C40 493 0 460 0 402C0 340 45 304 120 304C185 304 220 325 225 360Z'
  + 'M80 430C80 446 94 455 114 455C134 455 147 446 147 430C147 413 134 404 114 404C94 404 80 413 80 430Z'
  + 'M385 308H450V417H478V455H450V489H375V455H240V412ZM375 362L308 417H375Z';

/** The rainbow, as it falls along the name. */
const RAINBOW = [
  [-99, '#e4231b'], [180, '#e4501d'], [450, '#e4841a'], [640, '#e8b024'], [780, '#e6e033'], [930, '#a9c62a'],
  [1040, '#5da325'], [1180, '#12782a'], [1290, '#0d6b4a'], [1400, '#12679a'], [1556, '#1a69cc'],
] as const;

const FLAT = { D: '#d8392c', R: '#e0483a', A: '#ee7f3a', G: '#f3dc55', O: '#35a552', N: '#2f7fd0' } as const;

/** Photograph pixels to plate units. */
const SX = 0.08526;
const SY = 0.0991;

export function DragonPlate(props: { is64: boolean }) {
  const rainbow = createUniqueId();
  const paper = () => props.is64 ? '#3f4c66' : '#0e0e10';
  return (
    <svg viewBox={`0 0 ${DRAWN.width} ${DRAWN.height}`} role="img" aria-label={props.is64 ? 'DRAGON 64' : 'DRAGON 32'}>
      {/* The recess the plate is stuck down in. */}
      <rect x="-1" y="-1" width="342" height="34.2" rx="3" fill="rgba(255,255,255,.55)" />
      <rect x="-1" y="-1.2" width="342" height="33.7" rx="3" fill="rgba(60,48,24,.6)" />
      <rect width="340" height="32" rx="2.2" fill={paper()} />
      <Show
        when={props.is64}
        fallback={<>
          <linearGradient id={rainbow} gradientUnits="userSpaceOnUse" x1="-99" x2="1556">
            <For each={RAINBOW}>
              {([x, colour]) => <stop offset={(x + 99) / 1655} stop-color={colour} />}
            </For>
          </linearGradient>
          <Dragon paper={paper()} transform="translate(11.8 -16.5) scale(.0659 .0767)" />
          <g transform={`translate(144.1 -23.8) scale(${SX} ${SY})`} fill-rule="evenodd">
            <path d={Object.values(LETTERS).join('')} fill={`url(#${rainbow})`} />
            <path d={THIRTY_TWO} fill="#f6f6f3" />
          </g>
          <g fill="#e4e4e0" font-family="Helvetica, Arial, sans-serif" font-size="4.2" font-weight="700">
            <text x="244.8" y="29.9" textLength="14.8" lengthAdjust="spacingAndGlyphs">DATA</text>
            <text x="264.7" y="29.9" textLength="12" lengthAdjust="spacingAndGlyphs">LTD.</text>
          </g>
        </>}
      >
        <Dragon paper={paper()} transform="translate(18.850 -2.150) scale(.0385 .0448)" />
        <g transform={`translate(71.8 -23.3) scale(${SX} ${SY})`} fill-rule="evenodd">
          <For each={Object.keys(LETTERS) as (keyof typeof LETTERS)[]}>
            {(letter) => <path d={LETTERS[letter]} fill={FLAT[letter]} />}
          </For>
          <path d={SIXTY_FOUR} transform="translate(1800)" fill="#f6f6f3" />
        </g>
      </Show>
    </svg>
  );
}
