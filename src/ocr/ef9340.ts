/** The G7400's page of characters (Thomson EF9340/41) as text. Mosaics and a
 *  program's own characters have no letter, and read as blanks. */

const LETTERS =
  '¿ÂÉ£$Ç#ÀÙÈŒÊ←↑→↓' + '°±éëïçûà÷èœê¼½¾ô' + ' !"Ë\u00E2%&\'()*+,-./' + '0123456789:;<=>?' +
  '@ABCDEFGHIJKLMNO' + 'PQRSTUVWXYZ[\\]î_' + '―abcdefghijklmno' + 'pqrstuvwxyz    ';

/** The character in a cell with attributes `a` and code `b`. */
export function ef9341Char(a: number, b: number): string {
  return a >= 0x80 || b >= 0x80 ? ' ' : LETTERS[b] ?? ' ';
}

/** The rows of a page as text, with the blank ends dropped. */
export function ef9340Text(columns: number, rows: readonly number[], cell: (x: number, y: number) => readonly [a: number, b: number]): string {
  const lines = rows.map(y => Array.from({ length: columns }, (_, x) => ef9341Char(...cell(x, y))).join('').trimEnd());
  return lines.join('\n').trimEnd();
}
