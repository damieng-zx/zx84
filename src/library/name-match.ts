/**
 * How a library's search box matches a name. A name's marks are easy to leave out
 * and people differ in how: DK'Tronics is found by "dk'tronics", "dktronics" and
 * "dk tronics", 3D-Tanx by "3d tanx", and Pérez by "perez".
 */

interface Folded {
  /** Lower case, with no accents or apostrophes. */
  readonly joined: string;
  /** The same with a space for each apostrophe and hyphen. */
  readonly spaced: string;
}

/** Every keystroke tests every title, so a folded name is kept. */
const cache = new Map<string, Folded>();

function fold(name: string): Folded {
  let folded = cache.get(name);
  if (!folded) {
    const plain = name.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '');
    folded = {
      joined: plain.replace(/['’‘`´]/g, ''),
      spaced: plain.replace(/['’‘`´\s-]+/g, ' ').trim(),
    };
    cache.set(name, folded);
  }
  return folded;
}

/** Whether `text`, as typed, is part of `name`. */
export function nameMatches(name: string | undefined, text: string): boolean {
  if (!name) return false;
  const wanted = fold(text);
  if (wanted.joined === '') return name.includes(text);
  const has = fold(name);
  return has.joined.includes(wanted.joined) || (wanted.spaced !== '' && has.spaced.includes(wanted.spaced));
}
