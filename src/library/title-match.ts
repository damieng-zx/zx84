/** What the browsers of the 8bitdb libraries ask of a title and its files. */

import type { LibraryQuery } from './catalog.ts';
import type { LibraryShot } from './library-source.ts';
import { nameMatches } from './name-match.ts';

export interface SearchableTitle {
  /** Its id in 8bitdb, which its pictures are named after. */
  id: string;
  title: string;
  aliases?: string[];
  year?: number;
  publisher?: string;
  developer?: string;
  /** An 8bitdb genre: "Arcade Game: Platform", "Utility", … */
  genre: string;
  /** The pictures there are of it. */
  shots?: LibraryShot[];
}

/** An empty set of genres lets everything through. */
export function matchesTitle(title: SearchableTitle, query: LibraryQuery, genres: ReadonlySet<string>): boolean {
  const names = [title.title, ...(title.aliases ?? [])];
  if (query.text && !names.some(name => nameMatches(name, query.text))) return false;
  if (query.negTerms.some(term => names.some(name => nameMatches(name, term)))) return false;
  if (query.publisher && ![title.publisher, title.developer].some(p => nameMatches(p, query.publisher))) return false;
  // A year bound leaves out titles with no known date.
  if (query.yearMin !== null && (title.year === undefined || title.year < query.yearMin)) return false;
  if (query.yearMax !== null && (title.year === undefined || title.year > query.yearMax)) return false;
  return genres.size === 0 || genres.has(title.genre);
}

/** Which of a title's versions to play: the one made for the current model, which
 *  its file lists first, else one that runs on it. */
export function versionForModel<F extends { readonly models: readonly string[] }>(files: readonly F[], current: string): F | undefined {
  return files.find(file => file.models[0] === current) ?? files.find(file => file.models.includes(current)) ?? files[0];
}

/** The model to run a file on: the current one when it will do, else the first
 *  it is known to run on. */
export function modelForFile(file: { readonly models: readonly string[] }, current: string): string {
  return file.models.includes(current) ? current : file.models[0];
}
