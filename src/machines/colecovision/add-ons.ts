/**
 * The ColecoVision's add-ons, as the Peripherals pane lists them. Pure data.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

/** The setting for what is on the expansion connector: an `ExpansionChoice`. */
export const EXPANSION_SETTING = 'colecovision-expansion';
/** The setting for what is in the controller ports: a `ControllerChoice`. */
export const CONTROLLERS_SETTING = 'colecovision-controllers';

export const COLECOVISION_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'expansion', label: 'Memory expansion', category: 'memory', setting: EXPANSION_SETTING, fit: 'live',
    title: 'What is on the expansion connector. Changing it restarts the console with its cartridge in.',
    choices: [
      { value: 'auto', label: 'Auto', title: 'The Super Game Module, or for the few programs known not to get on with it, the 24K RAM or nothing' },
      { value: 'none', label: 'None', title: 'A plain console with its 1K of RAM' },
      { value: 'ram24k', label: '24K RAM', title: 'RAM at 0x2000-0x7FFF from power-on, as an Adam gives a cartridge. A program that expects that range to be empty will not work' },
      { value: 'sgm', label: 'Super Game Module', title: '32K of RAM that a program switches in, and an AY-3-8910 sound chip' },
    ],
  },
  {
    id: 'controllers', label: 'Controllers', category: 'input', setting: CONTROLLERS_SETTING, fit: 'live',
    title: 'What is plugged into the two controller ports. The captured mouse turns the roller, ball or wheel.',
    choices: [
      { value: 'auto', label: 'Auto', title: 'What the cartridge was made for: the hand controllers for most' },
      { value: 'none', label: 'None', title: 'Nothing in either port' },
      { value: 'hand', label: 'Hand controllers', title: 'The two controllers that came with the console' },
      { value: 'super-action', label: 'Super Action', title: 'Super Action Controllers: purple and blue buttons, and a speed roller turned by the mouse or the comma and full stop keys' },
      { value: 'roller', label: 'Roller controller', title: 'The track ball, for Slither and Victory: arrow keys or the mouse' },
      { value: 'wheel', label: 'Steering wheel', title: 'Expansion Module 2, for Turbo, Destructor, Dukes of Hazzard and Bump \'n\' Jump: left and right or the mouse steer, the left button is the pedal, and up and down are the stick of the hand controller in port 2' },
    ],
  },
];
