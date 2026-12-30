/**
 * The Master Compact's configuration: a PCD8572 EEPROM (`cores/i2c-eeprom.ts`)
 * where the Master 128 has a clock chip on a battery. There is no clock.
 *
 * The I²C bus is two lines of the System VIA's port B, worked by the OS a bit at
 * a time: SDA is bit 4 and SCL is bit 5, both with pull-ups (Master Compact
 * Service Manual, October 1986, 5.4 and figure 5).
 */

import { I2C_EEPROM_SIZE } from '@/cores/i2c-eeprom.ts';

/** SDA and SCL on port B. */
export const EEPROM_SDA = 0x10;
export const EEPROM_SCL = 0x20;

/** Programming a row of eight bytes takes 7 ms, in cycles of the 2 MHz CPU. */
export const EEPROM_WRITE_CYCLES = 14_000;

/** Where the OS puts its mark, and the mark: at power-on it reads the last byte,
 *  and when the low seven bits are not &30 it takes the EEPROM for a blank one,
 *  writes the settings below over it and says "Options reset". */
const MARK_AT = I2C_EEPROM_SIZE - 1;
const MARK = 0xB0;

/** What a new machine has: the settings the OS itself puts in a blank EEPROM, and
 *  falls back on without one (MOS 5.10, utilities ROM &9E54). They are BASIC and
 *  the ADFS, in Mode 7, with the drive's directory not asked for and nothing
 *  started until SHIFT+BREAK. (Acorn's factory set its machines to start the
 *  Welcome disc instead, and one without that disc in it seemed to hang.) The
 *  bytes mean what the Master 128's do; 18 is the joystick, and 19 the country, 0
 *  for the United Kingdom. */
export function compactConfiguration(): Uint8Array {
  const bytes = new Uint8Array(I2C_EEPROM_SIZE);
  bytes.set([
    0x00,        // 0       Econet station
    0xFE, 0x00,  // 1, 2    file server 254
    0xEB, 0x00,  // 3, 4    printer server 235
    0xED,        // 5       language ROM 14 (BASIC), filing system ROM 13 (ADFS)
    0xFF, 0xFF,  // 6, 7    every ROM plugged in
    0x00,        // 8       Edit
    0x00,        // 9       telecommunications
    0xF7,        // 10      Mode 7; TV 255,1
    0xE3,        // 11      CAPS; 3 ms drives; floppy; NODIR
    0x20, 0x08,  // 12, 13  key repeat: after 32, every 8 hundredths of a second
    0x0A,        // 14      the printer ignores line feeds
    0x2C,        // 15      no Tube; printer 1; 1200 baud
    0x80,        // 16      quiet; no boot; scrolling; data format 4
    0x00,        // 17
    0x03,        // 18      the joystick's speed as cursor keys
  ]);
  bytes[MARK_AT] = MARK;
  return bytes;
}
