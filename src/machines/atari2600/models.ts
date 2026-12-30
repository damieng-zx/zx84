/**
 * Atari 2600 models.
 *
 *  - `atari2600`  the Video Computer System (1977): a 6507, a 6532 with the
 *                 128 bytes of RAM, and the TIA. The TV standard is a setting.
 */

export type Atari2600Model = 'atari2600';

export const isAtari2600Model = (model: string): model is Atari2600Model => model === 'atari2600';
