/** What the browsers of the 8bitdb libraries ask of a title and its files. */

import type { LibraryQuery } from './catalog.ts';
import { nameMatches } from './name-match.ts';

export interface SearchableTitle {
  title: string;
  aliases?: string[];
  year?: number;
  publisher?: string;
  developer?: string;
  /** An 8bitdb genre: "Arcade Game: Platform", "Utility", … */
  genre: string;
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

/** The model to run a file on: the current one when it will do, else the first
 *  it is known to run on. */
export function modelForFile(file: { readonly models: readonly string[] }, current: string): string {
  return file.models.includes(current) ? current : file.models[0];
}
