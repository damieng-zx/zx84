/** The IEEE-488 lines as one number: a set bit is a line held low (true). */

export const IEEE_ATN = 0x01;
export const IEEE_NRFD = 0x02;
export const IEEE_NDAC = 0x04;
export const IEEE_DAV = 0x08;
export const IEEE_EOI = 0x10;
/** The data lines, DIO1 in bit 8. */
export const IEEE_DATA_SHIFT = 8;
