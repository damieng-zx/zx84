/**
 * The lettering on both cases, traced square-on from photographs on Wikimedia
 * Commons: the MO5's from "Thomson MO5-IMG 1732", the TO7/70's from "Thomson
 * TO7-70". The maker's name and emblem are the same artwork on both.
 */

/** Design units a pixel of each tracing makes, at 40 units a key. */
const NAME_SCALE = 1 / 6.675;
const TO7_SCALE = 1 / 7.5;
const MAKER_SCALE = 1 / 13.35;

/** The model names are drawn in outline, a unit thick. */
export const MO5_NAME = { width: 192, height: 44 } as const;
export function Mo5Name() {
  return (
    <svg viewBox={`0 0 ${MO5_NAME.width} ${MO5_NAME.height}`} role="img" aria-label="MO5">
      <g transform={`scale(${NAME_SCALE}) translate(-43 -63)`} fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="miter">
        <path d="M46 74H182L288 267L386 74H524V358H444V133L322 358H252L127 131V358H46Z" />
        <path d="M680 66H830C918 66 943 100 943 210C943 322 918 355 830 355H680C588 355 560 322 560 210C560 100 588 66 680 66Z" />
        <path d="M690 132H815C850 132 861 145 861 180V242C861 277 850 290 815 290H690C655 290 643 277 643 242V180C643 145 655 132 690 132Z" />
        <path d="M995 74H1303V127H1063V189C1072 172 1090 168 1120 168H1225C1295 168 1319 200 1319 262C1319 330 1295 357 1225 357H1120C1030 357 988 340 987 271H1059C1060 295 1072 301 1095 301H1200C1232 301 1242 290 1242 262C1242 230 1232 218 1200 218H1090C1075 218 1068 224 1065 240H995Z" />
      </g>
    </svg>
  );
}

export const TO7_NAME = { width: 103, height: 28.6 } as const;
export function To7Name() {
  return (
    <svg viewBox={`0 0 ${TO7_NAME.width} ${TO7_NAME.height}`} role="img" aria-label="TO7 70">
      <g transform={`scale(${TO7_SCALE}) translate(-99 -90)`}>
        <g fill="none" stroke="currentColor" stroke-width="7">
          <path d="M103 98H341V152H249V297H182V152H103Z" />
          <path d="M440 94H530C600 94 620 118 620 198C620 278 600 302 530 302H440C366 302 346 278 346 198C346 118 366 94 440 94Z" />
          <path d="M435 149H530C552 149 558 158 558 178V219C558 239 552 248 530 248H435C413 248 407 239 407 219V178C407 158 413 149 435 149Z" />
          <path d="M636 99H866V152L749 297H670L786 152H636Z" />
        </g>
        <path fill="currentColor" fill-rule="evenodd" d="M650 113H684V120L668 138H658L672 121H650ZM694 113H711C717 113 719 116 719 125.500C719 135 717 138 711 138H694C688 138 686 135 686 125.500C686 116 688 113 694 113ZM697 120C695 120 694 121 694 123V128C694 130 695 131 697 131H708C710 131 711 130 711 128V123C711 121 710 120 708 120Z" />
      </g>
    </svg>
  );
}

const O = 'M110 -1H157C194 -1 205 14 205 60.500C205 107 194 122 157 122H110C73 122 62 107 62 60.500C62 14 73 -1 110 -1Z'
  + 'M119 34C105 34 101 39 101 50V72C101 84 105 88 119 88H149C163 88 167 84 167 72V50C167 39 163 34 149 34Z';

/** THOMSON and the emblem, in the photograph's pixels from the T's left edge. */
function Maker() {
  return (
    <g transform="translate(204 0)" fill="currentColor" fill-rule="evenodd">
      <path d="M-204 0H-37V39H22V0H65V121H22V79H-37V121H-80V38H-117V121H-161V38H-204Z" />
      <path d={O} />
      <path d="M205 0H273L294 53L318 0H383V121H343V47L311 121H278L246 43V121H205Z" />
      <path d="M508 43H464C463 33 456 30 444 30H440C428 30 424 33 424 38C424 44 428 46 440 47L470 49C497 51 511 62 511 84C511 110 492 122 455 122H437C402 122 384 110 383 78H427C428 88 434 92 447 92H455C466 92 470 89 470 84C470 78 466 76 455 75L425 73C397 71 383 60 383 38C383 12 402 -1 438 -1H455C490 -1 507 12 508 43Z" />
      <path d={O} transform="translate(447 0)" />
      <path d="M652 0H711L762 71V0H802V121H746L692 52V121H652Z" />
      {/* The emblem: a hexagon with a hole, two notches and two slots. */}
      <path d="M942.5 -14L1026 19.500V53.500H1009V76H1026V112.500L940 144.500L856.5 108.500V75H874V52H856.500V16ZM942.5 26L911 38.500V91L941 103.500L972.5 91V38.500ZM946 -1.500V12.500L1016 42.500V27.500ZM868.5 86.500V101L937.5 129.500V114.500Z" />
    </g>
  );
}

/** The MO5's part number, as strokes. */
const PART_NUMBER = [
  'M85 0V82C85 103 95 110 112.5 110S140 103 140 82V0',
  'M220 40V38C220 17 212 10 195 10S170 17 170 38V82C170 103 178 110 195 110S220 103 220 82V78',
  'M337 10H292L290 58C296 48 304 45 313 45C330 45 335 54 335 75V84C335 103 328 110 312 110S290 102 290 84',
  ...[352, 452, 528].map((x) => `M${x + 10} 38C${x + 10} 17 ${x + 19} 10 ${x + 36.5} 10S${x + 63} 17 ${x + 63} 38V82C${x + 63} 103 ${x + 54} 110 ${x + 36.5} 110S${x + 10} 103 ${x + 10} 82Z`),
  'M627 120V10L606 27',
].join('');

/** "UC 50.001 THOMSON" and the emblem, on the right of the MO5's case. */
export const MO5_MAKER = { width: 143, height: 12 } as const;
export function Mo5Maker() {
  return (
    <svg viewBox={`0 0 ${MO5_MAKER.width} ${MO5_MAKER.height}`} role="img" aria-label="UC 50.001 THOMSON">
      <g transform={`scale(${MAKER_SCALE}) translate(-68 15)`}>
        <path d={PART_NUMBER} fill="none" stroke="currentColor" stroke-width="20" />
        <path d="M429 101H448V120H429Z" fill="currentColor" />
        <g transform="translate(746 0)"><Maker /></g>
      </g>
    </svg>
  );
}

/** The TO7/70's metal plate. */
export const TO7_MAKER = { width: 100, height: 16 } as const;
export function To7Maker() {
  return (
    <svg viewBox={`0 0 ${TO7_MAKER.width} ${TO7_MAKER.height}`} role="img" aria-label="THOMSON">
      <rect x=".4" y=".4" width="99.2" height="15.2" fill="#dfe1ea" stroke="#7b6a66" stroke-width=".8" />
      <g transform={`translate(4.2 3.8) scale(${MAKER_SCALE * 0.985})`} stroke="#fff" stroke-width="5"><Maker /></g>
    </svg>
  );
}
