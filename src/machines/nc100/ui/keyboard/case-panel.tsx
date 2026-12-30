/**
 * The panel round the Notepad's screen, without the screen: the names above it,
 * and the word processor's key guide below. Measured from a photograph of a UK
 * machine and drawn in the keyboard's own units. "Amstrad" and "Notepad"
 * are outlines traced from it, with the photograph's tilt taken out.
 *
 * The NC150's panel, in its two languages, has the names larger, one above the
 * other, and the logos of its three games, traced the same way.
 *
 * Then the NC200's lid and hinge, which have the same name and the same guide.
 */

import { For } from 'solid-js';
import type { NcLanguage } from '../../models.ts';
import { NC100_PANEL, NC150_PANEL, NC200_CASE } from './scene-geometry.ts';

/** "Amstrad" from the start of its baseline, twenty to a keyboard unit. */
const AMSTRAD =
  'M180-264l5-1 13 5 2 10 9 13 25 65 8 14 1 9 6 10 6 18 27 65 6 9 1 9 7 10 18 8 3 5-1 5-14 8-61 1-37-2-5'
  + '-4 0-4 5-9 12-15 0-5-6-23-7-14-8-8-43-5-9 2-28 0-14 6-4 4-10 14-8 24 1 9 10 9 1 5-4 11-10 3-32 0-24 '
  + '0-7-2-5-5-1-9 4-5 14-7 10-8 15-19 108-182zM1484-282l14-2 10 1 5 5 4 14-3 23-3 38 2 14-9 94-2 56 1 5 '
  + '9 8 0 6-5 7-9 6-38 9-28-7-28 6-24 3-32-5-21-9-23-18-7-9 0-9-5-14-5-3-3 8 0 14 13 13-3 10-12 8-38 12-14'
  + '-1-14-5-42 9-37-2-17-11-10-14-2-18 4-14 15-15 19-12 25-8 36-5 9-5 8-15-2-19-6-9-14-7-11 3-17 31-14 9'
  + '-19 5-14-4-9-9-24-2-14-6-18 2-8 6-7 10-5 33-2 38 9 23-2 4-4 5-9 3-57-1-9-2-7-6 0-5 16-19 4-19-1-24 4'
  + '-47-12-23 2-4 7-5 15-8 38-8 4 1 14 12 5 1 14-8 28-9 19 8 3 6 2 15 4 2 10-10 37-17 19-5 42-2 28 6 10 '
  + '9 10 16 8 50 1-4 4-3 4-16 11-14 20-20 17-11 18-8 24-4 47 0 9-3 5-10 0-10 3-14 1-33-11-13-2-5 1-5 12-10'
  + 'zM900-212l12-3 4 3 5 9 1 19 4 5 14 6 22 1 4 10-3 5-4 3-15 5-14 1-12 11-3 42-4 19 0 33 10 10 9 2 14-3'
  + ' 6 3 2 5-1 5-8 9-31 14-14 2-24-3-14-9-9-10-4-23 8-94-4-9-19-7-8 7-4 15-7 4-4 0-7-4-22-23-9-3-9-1-10 '
  + '2-10 8-2 5 3 9 5 6 10 8 32 14 15 12 11 14 5 14-1 24-4 9-12 16-19 11-23 5-28 4-43-3-18-11-24 10-51 1-14'
  + '-3-6-8 14-29 6-80-5-16-28-6-10 1-12 14-5 9 1 14-4 14-4 52 9 23-2 5-6 5-14 4-9-2-43 2-8-2-4-4-1-5 18-33'
  + ' 2-38 2-9 0-33 0-5-9-10-14-3-14 2-9 4-8 9-4 9-6 76 3 14 7 9-2 9-6 5-22 4-46-1-10-3-8-7 7-9 11-10 5-19'
  + ' 2-47 4-14-2-15-8-17 5-10 22-12 32-6 10 1 9 8 5 0 14-3 14-6 28-5 33 5 23 16 10-2 18-9 38-10 19 1 18 '
  + '8 12 14 5 18 0 42-4 15 1 9-5 28 9 19 6 2 6-12 1-9 3-5 9-6 9 2 14 20 19 12 23 2 10-6 6-8 2-5-4-9-17-14'
  + '-21-9-9-7-14-6-17-23-2-9 1-24 14-21 9-8 33-12 28 1 19-2 19 4 14 6 9 0zM157-174l-9 6-19 32-1 10 1 5 5'
  + ' 3 37 1 7-6 3-14-19-37zM1404-153l-19 6-19 19-7 28 2 28 18 28 11 10 9 5 28 3 5-3 6-8 5-19 3-77-5-9-9-7'
  + 'zM1193-67l-12 10-5 10 1 4 4 10 7 6 5 2 9-1 14-8 5-24-5-9-4-2-10-1z';

/** "Notepad", from the same origin and to the same scale. */
const NOTEPAD =
  'M1839-101l10-1 5 6 4 18-2 28-37 151-18 47-10 20-12 10-14 2-6-2-9-9-29-93-11-46-6-18-5-7-11 11-18 52-16'
  + ' 38-1 10-15 30-12 31-35 63-23 23-19 5-6-3-5-5 1-9 17-24 33-62 16-40 16-46 41-93 4-16 16-24 12-10 14-2'
  + ' 10 2 13 8 1 10 9 23 16 51 9 37 8 22 5 3 9-25 3-24 7-24 4-28 9-28 6-29 12-23zM2645-319l8 0 5 4 3 9 0'
  + ' 19-7 28-3 33-7 19-10 38 3 4 4-1 14-13 11-5 7 5 1 4-1 5-8 12-27 27-28 5-20 15-14 3-10 0-14-8-5 0-9 5'
  + '-14 16-14 9-28 10-14 8-19 5-23-7-57 35-32 15-19 1-4 6-2 14 0 47-7 19-6 5-9 1-5-2-3-4-4-14 1-28 5-42-4'
  + '-13-37 34-38 22-14 5-19 3-14-3-9-5-9 1-57 43-18 6-5-1-9-8-5-13-5-2-4 2-24 15-23 11-28 27-38 21-33 3-14'
  + '-6-6-7-8-15-3-13 2-23 13-24 14-19 16-18 33-23 19-6 19 9 18-1 10 3 6 8 4 10-1 23 2 5 3 2 4-2 7-5 35-48'
  + ' 13-29-3-11-9 0-10-7 1-9 18-13 9-3 5-4 21-52 3-5 9-8 9-2 5 2 5 6-2 20-5 19 2 7 7 6 4 10-2 4-18 13-9 '
  + '12-12 33-6 28-6 15-1 14 1 2 4 0 4-3 12-9 18-20 22-43 19-24 24-19 21-10 16-5 10 2 9 4 6 7 2 14-3 13-11'
  + ' 15-22 22-46 27 4 6 15-1 27-17 14-13 42-48 28-48 10-6 23-5 24-14 28-3 12 11 11 20 5-2 7-14 12-15 28-23'
  + ' 19-9 9-7 23-5 8 4 3 5-2 42 5 2 29-50 23-22 14-8 9-9 11-42 3-19 5-14 9-10zM2590-188l-14 26-1 19 5 5 '
  + '10-5 4-5 9-20-1-19-3-3zM2501-165l-13 6-16 14-14 17-9 17 1 9 4 6 10-2 15-19 19-33 4-10zM2365-119l-8 6'
  + '-26 38-5 10-4 14 2 5 8 1 14-9 15-17 12-29 4-14-3-5zM2219-76l-14 9-18 19-3 11 3 2 8-3 20-15 11-18-2-5'
  + 'zM1943 13l-27 24-14 24-3 19 2 9 4 9 10 5 9-2 19-13 10-15 1-4-7-10-2-9 0-19 3-16z';

/** "friendly", the lines of its script, twenty-one to a keyboard unit. */
const FRIENDLY =
  'M208 185C196 235 166 330 140 410C120 470 92 540 110 557C135 575 180 530 194 460C202 415 188 400 205 385C245 362 275 320 300 270'
  + 'M100 390C125 378 150 360 165 335M283 278C305 262 325 260 347 268C352 290 318 340 326 376C345 388 405 330 442 262'
  + 'C425 300 408 335 425 350C455 348 495 318 530 285C575 262 582 226 556 224C520 232 497 300 520 325C560 335 600 290 628 240L610 300'
  + 'C640 260 680 212 712 204C712 235 684 265 692 290C722 284 740 262 752 240C765 212 785 198 806 206M806 206C780 212 755 240 760 262'
  + 'C780 268 810 225 820 195L852 95C835 150 800 225 812 246C840 240 900 150 912 100C905 145 872 215 884 235C905 235 930 205 948 170'
  + 'C934 195 932 215 948 213C966 208 986 182 996 158C988 205 978 250 962 280';

/** The NC150's "Amstrad", in another face: 10.9 to a keyboard unit. */
const NC150_AMSTRAD =
  'M979 16l3 3 1 176 4 6 10 0 1 2-1 4-35 11-6 0-5-9-18 7-24 2-16-4-15-9-12-14-6-14-1-21 2-13 6-14 4-8 12-12 15-9 14-3 2'
  + '0 0 17 3 2-6-1-54-3-4-13-1-1-7 36-8zM112 35l5 0 2 2 6 15 4 5 12 29 12 25 3 8 4 6 35 78 10 8 10 2 0 4-2 2-76-1-1-1 1-'
  + '5 10-1 6-4 0-10-16-38-2-2-14 0-38 0-6 0-3 2-13 37 0 7 5 7 13 2 0 6-54 1-5-1-1-2 2-4 14-4 8-11 10-19 10-28 14-31 24-6'
  + '2 2-2 3-9zM589 64l3 1 1 35 32 1 2 2-3 8-2 2-29 0-1 2 1 78 1 3 3 4 7 2 9-2 8-5 3 0 2 4-2 5-12 6-13 8-13 1-11-4-7-6-4-'
  + '6-3-13 0-74-2-3-14 0-4 0-2-2 2-8 18-11zM102 83l-8 19-14 43 3 1 25 0 19 0 2-4-24-57zM791 97l15 0 5 2 6 4 3 0 8 9 3 7 '
  + '3 17 0 59 3 4 12-1 0 7-36 12-6-1-2-8-3-1-19 9-9 2-16 0-11-5-9-8-3-8 0-14 5-8 13-10 18-7 31-6 0-29-3-7-8-5-5-2-11 1-7'
  + ' 5-1 5 2 9-1 7-21 9-6 0-5-10 1-8 2-6 10-10 16-8zM709 97l10 0 4 4 0 34-1 2-6-1-3-6-6-3-13 0-15 10-2 5 1 60 5 6 9 2 1 '
  + '5-2 2-46 0-9 0-2-3 2-4 9-3 3-6 0-71-2-7-14-3 1-7 43-14 1 26 2 0 6-10 10-11 6-5zM485 98l19 1 19 4 2 30-2 2-5 0-2-2-2-'
  + '9-9-12-11-5-12 0-9 5-4 6 0 6 3 7 5 4 16 10 10 4 17 12 7 10 2 7 0 12-2 7-3 6-5 5-18 9-10 2-5 0-25-1-13-3-4-4 0-25 2-2'
  + ' 6 1 6 15 7 7 7 3 6 1 15 0 6-3 6-9 0-6-4-6-26-16-8-3-12-8-6-9-4-8 0-14 2-8 5-9 10-8 15-5zM377 99l11 0 11 3 8 6 5 9 3'
  + ' 12 0 74 5 6 10 3 1 3-2 2-60 1-2-2 2-5 10-2 5-7 0-65-4-13-5-4-8-2-10 1-12 6-5 4-1 71 2 7 3 2 11 4-2 4-19 2-39-2 0-4 '
  + '2-2 7-1 5-7 0-40 0-27-4-11-6-5-6-1-11 0-9 4-8 5-2 5 2 21-1 44 2 9 3 3 9 2 1 5-13 2-45-1-1-5 11-4 2-2 1-7-1-69-3-7-10'
  + '-2-1-5 2-2 19-6 22-9 2 3-1 12 4 2 18-12 11-5 21-1 11 5 6 5 3 7 4 1 6-5 18-10zM920 105l-12 4-12 12-5 18-1 12 3 16 6 1'
  + '3 14 16 4 3 6 2 2 1 15 1 9-3 2-3 0-80-13-9-10-3zM799 161l-19 6-11 10-2 11 2 8 6 5 5 2 11 0 11-4 1-2 0-28 0-6z';

/** And its "Notepad", to the same scale. */
const NC150_NOTEPAD =
  'M675 17l6 1 3 5-2 25-14 45-23 46-1 9 3 1 12-8 26-26 2 0 2 4 0 7-4 6-26 24-12 7-11 2-7-4-14 12-14 5-12-2-5-8-3-1-18 1'
  + '8-20 14-8 1-7-4-11 11-15 4-9-3-7-9-13 12-17 12-29 14-19 1-5 22-4 41-6 6-4 0-3-3-1-15 6-45 4-21 0-8-8 12-22 24-25 16-'
  + '9 4-10 0-5-2-7-10-3 0-24 24-10 6-11 2-4-8 3-14-1-5-16 16-15 7-17 19-8 6-10 4-8 0-7-5-6-16 0-20 4-16 9-17 24-22 8-1 4'
  + ' 3 1 5 11 0 6 6 0 18-4 16 4 0 10-10 15-22 9-16 4-10 2-14-14 0-3-2-1-4 8-6 15-4 5-14 10-32 6-6 6 2 0 15-10 27 2 2 11 '
  + '0 1 6-2 4-9 2-7 6-20 66-2 13 4-1 26-28 8-22 19-24 13-11 11-5 13 0 5 5 1 12-8 19-11 12-9 7-26 13 4 10 12-1 17-11 23-2'
  + '8 9-8 19-26 10-19 8-3 4 1 1 3 11-10 12-6 14 0 6 4 2 6-1 24-10 18 2 2 20-20 9-19 8-11 19-17 26-15 15-3 10 1 2 7-3 5-2'
  + '1 2-21 12-14 12-9 12-6 12 4 14 5 2 15-14 30-45 6-4 5 0 3 4-14 35 3 2 27-28 6-14 10-15 16-14 22-12 16-45 12-22zM630 1'
  + '09l-17 11-12 15-5 16 1 8 3 4 5 1 7-4 15-16 4-9 2-13 0-12zM179 161l5 1 2 4-3 27-30 91-16 39-10 9-5 0-5-5-16-96-5-25-3'
  + '-2-32 93-2 6 3 4-5 2-15 38-8 16-7 7-14 3-4-1 0-5 9-12 20-43 27-79 20-52 5-6 7-4 9 1 5 7 17 100 1 6 3 2 29-87 14-34zM'
  + '451 163l-8 4-6 8-18 26-8 22 0 3 6-1 16-5 15-21 10-26-1-8zM355 192l-12 8-11 13-8 13 1 3 4-1 14-7 12-12 5-9 0-6-1-2zM2'
  + '13 234l-4 2-8 8-13 21-2 27 3 8 3 1 10-3 12-14-5-16 1-19z';

/** "Blockade", 5.46 to a keyboard unit, as the next two are. */
const BLOCKADE =
  'M109 14l6 0 1 1-9 0 1 3-2 3 2 2-2 4 2 2-2 1 2 3-2 4 2 2-2 2 2 2-1 3 0 5-13-4-11 3-6 5 0 5-2 2-1 6 3 2-1 2-20-4-1 15-'
  + '9 0-6-3 0-5-2-2-21 1-7-4 0-51 12-1 3 3 2 11 11 2 2-2 0-5 11 0 0 1-10 1 0 6 0 42 2 2 7 0 1-2 0-17 4-1 1 4 5 2-1-2-5-4'
  + ' 1-5 5 2-6-7 1-6 3 2 1-4-5-3 1-4-5 2 0-6 7 1 12-2 7 4 0 1-5 2-1-3-4-2-1 3-5 3-1 4 4-2 3 2-2-4 4-2 3 2-2 2 1 2 4-1 2 '
  + '4 4 2-1-5-5-2 2-5 2 0 6 5 3 6 14 2 2-1 0-31zM135 15l6 2 8 9 19 0 4 4 1 9 10 0 1-8 4-3-4-3 9-1 4 1 3 4 0 4 9-2 7 0 13'
  + ' 9 0 3-9 9 1 2 7 0 3 4 0 6-6 6-8 3-4 0-12-4-1 10-4 2-14 0-12-4-11-9-15-1-4 2-10-9 0-1 4-1 0 4 6 0 1-4-1 0-2 3 0-3 3-'
  + '2-4-1-1-4-4-1-2-4-4-1 0-3-4-2 0-2 5-2 0-5 4 2 2-2-1-4 5-1 0-4 3 0 0-2-5-3-2 3-3 0-1 4-3 1-3 5-4 1-1 4-3-1 1-18 4 2 0'
  + ' 8 1 0 4-1zM141 32l-2 2 2 3 2-2 3 2 3-2 2 2 2-2 2 1 3-1-1-2-4 1-2-2-3 2-3-2-2 2zM161 32l-1 1 0 3 4-1 2 0 0-2zM20 36l'
  + '-7 1 15 0 6-1zM136 38l-2 3 5-1 2 2 2-1 0-3-5 1zM161 38l-1 1 0 2 5-1 2 0-1-2-2 1zM19 38l-2 1 2 1 11-1 2-1zM53 40l3 3-'
  + '3 3-3-2-1 0 1 2-1 5-1 1-2-1 0-5 2-6zM117 42l2 6 5 0 0 5 5-1 1 6-2 1-3-5-5-1 0 15-1 2-6 0 2 4-3 7-8 5-14 0-4-1-3-3 11'
  + ' 2 7-1 8-7 1-5-12-1 6-2 0-3-9-3-4 4-1 4 6 2-4 2-6-4-1-6 3-6 10 1 3 2 6-1 2-4-2-4 6 1-2 3 2 2-1 4 3 2 0-16zM151 43l-4'
  + ' 2 0 4 2 3 3 0 4-3 0-5zM135 43l-1 1 1 3 6 0 2-2-1-2zM76 44l-3 3-5-2-4 3 1 6 5 0 2-5 3 0 2-2 0-3zM30 48l-4 3 0 6 3 0 '
  + '5-3 0-6zM53 50l2 0 1 4-5 2-1 3-2-1-1-5 3 2 0-3zM146 53l-2 1 2 3 2-1 9 1 1-1-1-3-3 2zM179 55l-3 3 0 6 3 1 4-3 2-1 0 3'
  + ' 1-2-2-6zM64 56l-4 3 0 2 4-1 2 2-2 5 2 0 1-2 4 0-1-3-4-2zM72 56l-2 5 3-1 3-2zM151 58l-6 1 0 3 7 0 6 0 0-2zM18 66l-2 '
  + '1 2 1 12 0z';

/** "Super Blockade". */
const SUPER_BLOCKADE =
  'M92 12l17 1-22 4 0 2 7 2 2 4 5-5 2 5 4-8 5 2 9-1 3 4 8-4 4 4-6 6 0 1 6-2 5-10 4 1 4-1 4 3-1 2-5 2 0-3-3 0-3 8-3 1 0 '
  + '1 26-10 3 0-2 3-27 11 0 3 7-4 3 3 0 2-22 21 22 23-3 6-3 1-3-1-19-18-1 19-21 0-52 0-2-2 0-9-3 2-9 9-9-7-1 0 0 7-10 1-'
  + '2-2 0-70 11 0 1 7 10-7 12 11 1-11 10-1 2 2 0 18 2 0 6-5 12 12 3 1 12-13 5 2 4 5 3-1 2-5-5 0 0-3-5-3-4 4-9 3-11 2 2-3'
  + ' 16-7 0-2-1-1-9-1-1-4 4-6zM193 18l8 0 1 1 0 29 6-3 4-5 2 0 18 17 0 6-4 4-14 1 6 6-1 3-5 4-3 0-8-8-1 1 0 7-2 1-9 0-2-'
  + '7-8 7-6-5-2 0 1 4-2 1-10 0-1-1 0-6-2 0-8 7-18-17-3-4 21-21 4 1 4 6 2-7 1-1 11 1 1 5 2 0 4-5 2 0 7 6 1-27zM121 26l-2 '
  + '2 1 9 12-4 4-2-3 1-7 0zM31 34l-7 5 7 7 7-6zM134 36l-17 8 3 1 0 4 1 2 7-6 6-8zM106 44l-5 7-8-3-6 5 5 7 2 0 4-3 2-1 7 '
  + '6 0-9-2-5 2-2zM65 47l-7 7 6 7 7-6-1-2zM43 50l-4 4 3 3 2 1zM152 55l-7 5 7 7 7-5zM181 55l-4 2-3 5 4 4 3 1 6-4 1-3zM79 '
  + '62l-14 13-8-6 0 8 34 0 16 0 0-13-12 10-3 1zM31 62l-7 6 7 7 7-6z';

/** "Trikade". */
const TRIKADE =
  'M79 14l7 7-2 3-5 4-7-7zM171 14l2 2 16-1 5 4 4 5 0 32-6 8-11 2-7-1-3 2-2-2-8 0 0-6 5-5 0-28-5-5 0-4 1-2 7 1zM48 15l2 '
  + '0 0 11-12-3-3 4 0 16 2-1 8 0 1-1 3 2 15-1 4 2 5 7 1-15-3-6 17-1-3 7 0 26 0 6 3 5-16 1-1-2 0-3 0 2-8 3 6 8 12 11-3 1-'
  + '9 0-3 0-2-5-11-10-1 7 3 8-17-1 3-6-1-34-4-5-1 1 0 11 3 6-17 0 3-11-1-29-2-2-3 0-10 2 0-11 17 1 5-1 3 1zM180 23l-3 3 '
  + '0 27 3 4 3 0 5-4 0-26-4-3zM138 29l16 0-3 5 0 4 3 6 1 10 3 6 0 4 6 17-12 0-1-2 1-5-2-6-6 5-7-5-2 7 1 6-12 1 4 4 0 3-1'
  + '4 0-1-4-9-10-3 0 0 8 2 6-15 0 1-15 0-22-3-7 10-7 8 7-3 5 0 10 2 0 12-11 1-4 14 0 0 2-21 20 11 13 3 0 6-16 0-4 4-11 0'
  + '-5 3-6 0-5-3-3zM208 42l3 2 4-2 15 0 0 12-6-3-6 0-3 3 0 8 4-2 6 7-5 7-5-1 0 8 3 5 6-1 6-2 0 10-18-1-2 3-2 0-1-2-6 0-2'
  + '-1 1-5 4-4 0-26-1-4-4-4 0-5 1-1 6 0zM143 49l-4 12 0 1 4-3 5 2-2-10zM55 50l-3 3 0 12 7 0 4-4 0-7-3-3z';

/** What each of the top row's keys does with Function and with Control, and the
 *  lengths the words are printed at. */
interface Guide {
  readonly functionKey: readonly [name: string, width: number];
  readonly controlKey: readonly [name: string, width: number];
  readonly x: number;
  readonly pitch: number;
  readonly keys: readonly (readonly [
    key: string, withFunction: string, width: number, withControl: string, width: number,
  ])[];
}

const UK_GUIDE: Guide = {
  functionKey: ['Function', 25], controlKey: ['Control', 21.5], x: 40, pitch: 35.2,
  keys: [
    ['1', 'Spell text', 23.5, 'Spell word', 26.1],
    ['2', 'Documents', 27.3, 'Insert line', 24.1],
    ['3', 'Configure', 23.2, 'Delete line', 26.1],
    ['4', 'Codes on/off', 30.2, 'Insert on/off', 29.9],
    ['5', 'Find', 10, 'Find previous', 29.7],
    ['6', 'Replace', 18.3, 'Find next', 21.7],
    ['7', 'Layout', 15.6, 'Bold', 10.3],
    ['8', 'Status', 15, 'Underline', 22.3],
    ['9', 'Mark block', 25.5, 'Page back', 23.5],
    ['0', 'Copy block', 25.2, 'Page forward', 30.4],
    ['\u2212', 'Move block', 26.6, 'Italic', 11.4],
    ['=', 'Word count', 27.3, 'Centre', 15.6],
    ['Del\u2192', 'Delete block', 29.7, 'Delete end', 25.5],
    ['\u2190Del', 'Delete text', 26.4, 'Delete start', 28.4],
  ],
};

const GUIDES: Readonly<Record<NcLanguage, Guide>> = {
  uk: UK_GUIDE,
  // The same commands, over the NC150's keys.
  en: { ...UK_GUIDE, x: 37, pitch: 35.65 },
  fr: {
    functionKey: ['Fonction', 24.2], controlKey: ['Control', 20.6], x: 37, pitch: 35.65,
    keys: [
      ['1', 'Dico texte', 25.9, 'Dico mot', 23.1],
      ['2', 'Documents', 27.2, 'Inser. ligne', 28.3],
      ['3', 'Config', 15.4, 'Eff ligne', 21.7],
      ['4', 'Codes oui/non', 34, 'Inser oui/non', 31.9],
      ['5', 'Recherche', 25.3, 'Rech. arriere', 31.1],
      ['6', 'Remplace', 23.4, 'Rech. avant', 29.7],
      ['7', 'Présentation', 31.5, 'Gras', 11],
      ['8', 'Etat', 9.4, 'Souligner', 22.8],
      ['9', 'Marq. bloc', 27, 'Retour page', 30],
      ['0', 'Copie bloc', 26.7, 'Page suivante', 33.6],
      [')', 'Dépl. Bloc', 26.1, 'Italique', 17.9],
      ['=', 'Compter mots', 34, 'Centre', 16],
      ['Eff\u2192', 'Eff bloc', 19.5, 'Eff après', 22.8],
      ['\u2190Eff', 'Eff texte', 22.3, 'Eff avant', 23.1],
    ],
  },
  it: {
    functionKey: ['Funzione', 25], controlKey: ['CTRL', 14.4], x: 38.7, pitch: 35.7,
    keys: [
      ['1', 'Ortogr.Testo', 30.2, 'Ortogr. Parola', 30.2],
      ['2', 'Documenti', 25.9, 'Inserisci Riga', 29.4],
      ['3', 'Configurazione', 33, 'Cancella Riga', 29.4],
      ['4', 'Codici sì/no', 25.6, 'Inserim. sì/no', 30],
      ['5', 'Trova', 11.7, 'Trova Preced.', 29.4],
      ['6', 'Sostituisci', 23.4, 'Trova Prossima', 33.5],
      ['7', 'Formato', 19, 'Grassetto', 22],
      ['8', 'Situazione', 22.9, 'Sottolinea', 22.3],
      ['9', 'Segna Blocco', 29.7, 'Pagina Indietro', 33],
      ['0', 'Copia Blocco', 28.3, 'Pagina Avanti', 29.4],
      ["'", 'Muovi Blocco', 29.4, 'Corsivo', 16.6],
      ['ì', 'Conta Parole', 27.8, 'Centratura', 23.2],
      ['Canc\u2192', 'Canc. Blocco', 28.3, 'Cancella Fine', 29.2],
      ['\u2190Canc', 'Cancella Testo', 32.2, 'Cancella Inizio', 31.6],
    ],
  },
};

const WHITE = '#dcdade';
const YELLOW = '#ecd84c';
const BLUE = '#7db9ee';
const SANS = 'Helvetica, Arial, sans-serif';

/** The key guide, over a panel whose bottom edge is at `bottom`. */
function KeyGuide(props: { bottom: number; language?: NcLanguage }) {
  const guide = () => GUIDES[props.language ?? 'uk'];
  return (
    <g font-family={SANS} font-size="6.2" font-weight="500">
      <text x="5" y={props.bottom - 11.8} fill={YELLOW} textLength={guide().functionKey[1]} lengthAdjust="spacingAndGlyphs">{guide().functionKey[0]}</text>
      <text x="4.5" y={props.bottom - 4} fill={WHITE} textLength={guide().controlKey[1]} lengthAdjust="spacingAndGlyphs">{guide().controlKey[0]}</text>
      <For each={guide().keys}>
        {([key, fn, fnWidth, control, controlWidth], i) => (
          <g transform={`translate(${guide().x + i() * guide().pitch} ${props.bottom})`}>
            <text x="1" y="-20" fill={WHITE} font-size="7.8">{key}</text>
            <text y="-11.8" fill={YELLOW} textLength={fnWidth} lengthAdjust="spacingAndGlyphs">{fn}</text>
            <text y="-4" fill={WHITE} textLength={controlWidth} lengthAdjust="spacingAndGlyphs">{control}</text>
          </g>
        )}
      </For>
    </g>
  );
}

const panelOutline = ({ width, height, step }: typeof NC100_PANEL | typeof NC150_PANEL): string =>
  `M3 0H${step.x}L${step.x + step.width} ${step.height}H${width - 3}l3 3V${height}H0V3Z`;

export function Nc100Panel() {
  const { width, height } = NC100_PANEL;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Amstrad Notepad Computer NC100">
      <path d={panelOutline(NC100_PANEL)} fill="#2b292d" stroke="#17161a" stroke-width=".8" />
      <g transform="translate(36 25)">
        <path d={AMSTRAD} transform="scale(.05)" fill={BLUE} fill-rule="evenodd" />
        <path d={NOTEPAD} transform="scale(.05)" fill={WHITE} fill-rule="evenodd" />
        <text x="126.4" y="-.4" fill={WHITE} font-family={`'Gill Sans', 'Gill Sans MT', ${SANS}`} font-size="5.7" font-weight="600" textLength="50.2" lengthAdjust="spacingAndGlyphs">COMPUTER</text>
        <text x="182.2" y="-.4" fill={WHITE} font-family={`'Gill Sans', 'Gill Sans MT', ${SANS}`} font-size="5.7" font-weight="600" textLength="28.6" lengthAdjust="spacingAndGlyphs">NC100</text>
      </g>
      <g transform="translate(445.4 28)">
        <text x="3" y="10.6" fill="none" stroke="#8d8a90" stroke-width=".7" font-family={SANS} font-size="10.2" font-weight="700" textLength="27" lengthAdjust="spacingAndGlyphs">User</text>
        <path d={FRIENDLY} transform="scale(.0473)" fill="none" stroke={BLUE} stroke-width="22" stroke-linecap="round" stroke-linejoin="round" />
      </g>
      <KeyGuide bottom={height} />
    </svg>
  );
}

/** What the NC150's panel says. The English is ours: there was no such machine. */
const NC150_PRINT = {
  en: { computer: 'COMPUTER', computerWidth: 48.5, play: 'To play games, press', playWidth: 43, functionKey: 'Function' },
  fr: { computer: 'ORDINATEUR', computerWidth: 55, play: 'Pour jouer, pressez', playWidth: 43, functionKey: 'Fonction' },
  it: { computer: 'COMPUTER', computerWidth: 48.5, play: 'Per giocare premi', playWidth: 42.5, functionKey: 'Funzione' },
} as const;

export function Nc150Panel(props: { language: NcLanguage }) {
  const { width, height, step } = NC150_PANEL;
  const print = () => NC150_PRINT[props.language === 'uk' ? 'en' : props.language];
  const wide = { 'font-family': SANS, 'font-size': '5', 'font-weight': '500', lengthAdjust: 'spacingAndGlyphs' } as const;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Amstrad Notepad ${print().computer} NC150`}>
      <path d={panelOutline(NC150_PANEL)} fill="#15161d" stroke="#0c0d12" stroke-width=".8" />
      <path d={NC150_AMSTRAD} transform="translate(33.7 2.7) scale(.0916)" fill="#c9ccd2" fill-rule="evenodd" />
      <path d={NC150_NOTEPAD} transform="translate(49.8 23.2) scale(.0916)" fill="#e3dc49" fill-rule="evenodd" />
      <text x="35.2" y="64.3" fill="#c9ccd2" {...wide} textLength={print().computerWidth}>{print().computer}</text>
      <text x="96.2" y="64.3" fill="#c9ccd2" {...wide} textLength="29.1">NC150</text>
      <g transform="translate(211 3)">
        <text x="3.6" y="9.4" fill="none" stroke="#a9acb4" stroke-width=".7" font-family={SANS} font-size="9" font-weight="700" textLength="23" lengthAdjust="spacingAndGlyphs">User</text>
        <path d={FRIENDLY} transform="translate(-3.4 6.4) rotate(-11) scale(.0445)" fill="none" stroke="#56b4e2" stroke-width="24" stroke-linecap="round" stroke-linejoin="round" />
      </g>
      <g transform={`translate(0 ${step.height})`}>
        <text x="299.6" y="10.6" fill="#c9ccd2" font-family={SANS} font-size="5" textLength={print().playWidth} lengthAdjust="spacingAndGlyphs">{print().play}</text>
        <g fill="none" stroke="#d9d23f" stroke-width=".7">
          <rect x="302" y="13.4" width="22.4" height="11.8" rx="1" />
          <rect x="303.8" y="14.3" width="18.8" height="9" rx=".8" />
        </g>
        <text x="304.6" y="17.3" fill="#d9d23f" font-family={SANS} font-size="2.5" font-weight="700">{print().functionKey}</text>
        <g fill="none" stroke="#c9ccd2" stroke-width=".7">
          <rect x="328.6" y="13.4" width="12" height="11.8" rx="1" />
          <rect x="330.4" y="14.3" width="8.4" height="9" rx=".8" />
          <path d="M323 20.2L329.6 17.6M327.6 14.6L324.8 23.6" stroke-width="1.3" />
        </g>
        <text x="331" y="19" fill="#c9ccd2" font-family={SANS} font-size="4.6" font-weight="700">G</text>
        <path d={BLOCKADE} transform="translate(357.3 8.4) scale(.1833)" fill="#d8404c" fill-rule="evenodd" />
        <path d={SUPER_BLOCKADE} transform="translate(411.6 8.4) scale(.1833)" fill="#86cf55" fill-rule="evenodd" />
        <path d={TRIKADE} transform="translate(461.4 6.8) scale(.1833)" fill="#4fb4e6" fill-rule="evenodd" />
      </g>
      <KeyGuide bottom={height} language={props.language} />
    </svg>
  );
}

/** The NC200's lid below the screen's name, and the hinge: the block with the
 *  sounder's three waved slots and the lid's catch, the strip of controls under
 *  it, and the bar that runs on to the right. The power button is drawn here and
 *  pressed through the key laid over it. */
export function Nc200Case() {
  const { width, height } = NC200_CASE;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Amstrad NC200 Notebook">
      <path d={AMSTRAD} transform="translate(273.6 15) scale(.05)" fill={WHITE} fill-rule="evenodd" />
      <g transform="translate(47 19)">
        <rect width="536" height="32" fill="#0f1014" />
        <KeyGuide bottom={31} />
      </g>
      <rect x="301" y="56" width="329" height="26" fill="#34363f" />
      <path d="M301 60H630M301 74H630" stroke="#565964" stroke-width="1.4" />
      <path d="M301 82H630V84H301Z" fill="#14151a" />
      <path d="M54 54H299V84H54Z" fill="#2a2b33" stroke="#17181d" stroke-width=".8" />
      <For each={[0, 1, 2]}>
        {(i) => (<>
          <path d={`M89 ${60.8 + i * 7.4}q9 -2.4 18.5 0t18.5 0`} fill="none" stroke="#50525d" stroke-width="1.8" stroke-linecap="round" />
          <path d={`M89 ${60 + i * 7.4}q9 -2.4 18.5 0t18.5 0`} fill="none" stroke="#0a0b0e" stroke-width="1.8" stroke-linecap="round" />
        </>)}
      </For>
      <rect x="236" y="60" width="50" height="17" fill="#15161a" />
      <rect x="236" y="66" width="50" height="4" fill="#3a3c46" />
      <rect x="55" y="85" width="246" height="14" fill="#383a44" />
      <text x="116" y="94.4" fill={WHITE} font-family={SANS} font-size="7.2" font-weight="600" textLength="25" lengthAdjust="spacingAndGlyphs">On/Off</text>
      <circle cx="157" cy="92" r="5.8" fill="#17181d" stroke="#5a5c67" stroke-width=".9" />
      <rect x="193" y="87.6" width="85" height="8.8" rx="4.4" fill="#22232a" stroke="#17181d" stroke-width=".7" />
      <circle cx="290" cy="92" r="4.2" fill="#22232a" stroke="#17181d" stroke-width=".7" />
    </svg>
  );
}

/** Six slots over the sounder, 50 by 26. */
export function Nc100Speaker() {
  return (
    <svg viewBox="0 0 50 26" aria-hidden="true">
      <For each={[0, 1, 2, 3, 4, 5]}>
        {(i) => (<>
          <rect x="0" y={i * 4.8 + 0.6} width="50" height="1.6" rx=".8" fill="#7a7b84" />
          <rect x="0" y={i * 4.8} width="50" height="1.6" rx=".8" fill="#121115" />
        </>)}
      </For>
    </svg>
  );
}
